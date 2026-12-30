"""Home Assistant's to-do lists for jarvis-brain, on this box only.

The brain has no Home Assistant account. This opens the to-do services to it and nothing else.
"""

from http import HTTPStatus

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

SERVICES = ("get_items", "add_item", "remove_item")


class TodoView(HomeAssistantView):
    """POST {service, entity_id, data}."""

    url = "/api/jarvis/todo"
    name = "api:jarvis:todo"
    requires_auth = False

    async def post(self, request: web.Request) -> web.Response:
        """Run one of the three services."""
        # The connection's own address: a forwarded one is only a header. No Origin: not a web page.
        peer = request.transport.get_extra_info("peername") if request.transport else None
        if (
            not peer
            or peer[0] not in ("127.0.0.1", "::1", "::ffff:127.0.0.1")
            or "Origin" in request.headers
            or "X-Forwarded-For" in request.headers
            or request.content_type != "application/json"
        ):
            return self.json_message("Not from here", HTTPStatus.FORBIDDEN)
        hass: HomeAssistant = request.app["hass"]
        body = await request.json()
        service, entity_id = body.get("service"), str(body.get("entity_id"))
        if service not in SERVICES or not entity_id.startswith("todo."):
            return self.json_message("Unknown service", HTTPStatus.BAD_REQUEST)
        asks = service == "get_items"
        try:
            found = await hass.services.async_call(
                "todo",
                service,
                {"entity_id": entity_id, **(body.get("data") or {})},
                blocking=True,
                return_response=asks,
            )
        except (HomeAssistantError, ValueError) as err:
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        return self.json(found[entity_id] if asks else {})
