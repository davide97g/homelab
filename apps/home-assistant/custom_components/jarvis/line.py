"""The wake word starts a real Claude voice call (apps/tv/jarvis-line).

The Echo drops in on "jarvis", a second Echo that runs on this box and is Claude. If the
line is not up, nothing here happens and the wake word starts the usual pipeline.
"""

from time import monotonic

import aiohttp

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import LOGGER

READY = "http://127.0.0.1:18792/ready"
TIMEOUT = aiohttp.ClientTimeout(total=1)
PEER = "jarvis"
# A notice or a reopened microphone listens too, without a wake word before it.
HOLD_SECONDS = 20


class Line:
    """Places the calls."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Nothing is held back yet."""
        self.hass = hass
        self.held_until = 0.0

    def hold(self) -> None:
        """The next listening is not a wake word."""
        self.held_until = monotonic() + HOLD_SECONDS

    def _sensor(self, satellite: str) -> str | None:
        """The satellite's "Drop In" sensor."""
        registry = er.async_get(self.hass)
        entry = registry.async_get(satellite)
        if entry is None or entry.device_id is None:
            return None
        return next(
            (
                e.entity_id
                for e in er.async_entries_for_device(registry, entry.device_id)
                if e.domain == "sensor" and e.entity_id.endswith("_drop_in")
            ),
            None,
        )

    def busy(self, satellite: str | None) -> bool:
        """Whether this satellite is on a call: what the pipeline heard is not for it."""
        sensor = self._sensor(satellite) if satellite else None
        state = self.hass.states.get(sensor) if sensor else None
        return state is not None and state.state in ("calling", "ringing", "connected")

    def _action(self, satellite: str) -> str | None:
        """The ESPHome action of this satellite's own device."""
        entry = er.async_get(self.hass).async_get(satellite)
        device = dr.async_get(self.hass).async_get(entry.device_id) if entry and entry.device_id else None
        actions = [
            a
            for a in self.hass.services.async_services().get("esphome", {})
            if a.endswith("_drop_in")
        ]
        if device:
            macs = {v.replace(":", "")[-6:] for t, v in device.connections if t == dr.CONNECTION_NETWORK_MAC}
            for action in actions:
                if any(action.endswith(f"_{mac}_drop_in") for mac in macs):
                    return action
        return actions[0] if len(actions) == 1 else None

    @callback
    def async_start(self) -> CALLBACK_TYPE:
        """Listen for wake words."""

        @callback
        def changed(event: Event) -> None:
            new, old = event.data["new_state"], event.data["old_state"]
            if (
                new is not None
                and old is not None
                and new.domain == "assist_satellite"
                and new.state == "listening"
                and old.state == "idle"
                and monotonic() > self.held_until
                and not self.busy(new.entity_id)
            ):
                self.hass.async_create_task(self.call(new.entity_id))

        return self.hass.bus.async_listen(EVENT_STATE_CHANGED, changed)

    async def call(self, satellite: str) -> bool:
        """Drop in on Claude, if it can answer. Returns whether the call was placed."""
        action = self._action(satellite)
        if action is None:
            return False
        try:
            async with async_get_clientsession(self.hass).get(READY, timeout=TIMEOUT) as resp:
                if resp.status != 200:
                    return False
        except (aiohttp.ClientError, TimeoutError):
            return False
        LOGGER.info("Calling Claude from %s", satellite)
        try:
            await self.hass.services.async_call("esphome", action, {"target": PEER}, blocking=True)
        except HomeAssistantError as err:
            LOGGER.warning("The call from %s did not start: %s", satellite, err)
            return False
        return True
