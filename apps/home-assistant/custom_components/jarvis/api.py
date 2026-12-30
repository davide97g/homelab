"""Home Assistant's to-do lists for jarvis-brain, on this box only.

The brain has no Home Assistant account. This opens the to-do services to it and nothing else.
"""

from http import HTTPStatus

from aiohttp import web

from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError

SERVICES = ("get_items", "add_item", "remove_item")
WEATHER = "weather.home"


def _from_here(request: web.Request) -> bool:
    """A JSON request from a program on this box."""
    # The connection's own address: a forwarded one is only a header. No Origin: not a web page.
    peer = request.transport.get_extra_info("peername") if request.transport else None
    return bool(
        peer
        and peer[0] in ("127.0.0.1", "::1", "::ffff:127.0.0.1")
        and "Origin" not in request.headers
        and "X-Forwarded-For" not in request.headers
        and request.content_type == "application/json"
    )


class TodoView(HomeAssistantView):
    """POST {service, entity_id, data}."""

    url = "/api/jarvis/todo"
    name = "api:jarvis:todo"
    requires_auth = False

    async def post(self, request: web.Request) -> web.Response:
        """Run one of the three services."""
        if not _from_here(request):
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


class WeatherView(HomeAssistantView):
    """POST {}: today's forecast, for the morning briefing."""

    url = "/api/jarvis/weather"
    name = "api:jarvis:weather"
    requires_auth = False

    async def post(self, request: web.Request) -> web.Response:
        """Ask the weather entity for its daily forecast."""
        if not _from_here(request):
            return self.json_message("Not from here", HTTPStatus.FORBIDDEN)
        hass: HomeAssistant = request.app["hass"]
        try:
            found = await hass.services.async_call(
                "weather",
                "get_forecasts",
                {"entity_id": WEATHER, "type": "daily"},
                blocking=True,
                return_response=True,
            )
            today = found[WEATHER]["forecast"][0]
        except (HomeAssistantError, ValueError, KeyError, IndexError) as err:
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        return self.json(
            {"today": {k: today.get(k) for k in ("datetime", "condition", "temperature", "templow")}}
        )
