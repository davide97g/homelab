"""Says out loud what jarvis-brain has to report: timers, alerts, downloads, finished work.

A notice says what comes after it: nothing, a call with Claude for the answer ("call"), or,
for the brain's own jobs, listening through the usual pipeline (no "then" at all).
"""

from datetime import datetime, timedelta

import aiohttp

from homeassistant.core import CALLBACK_TYPE, HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.event import async_track_time_interval

from .call import Calls
from .const import LOGGER

# apps/tv/jarvis-brain, on this box: both use the host's network.
BRAIN = "http://127.0.0.1:18790"
EVERY = timedelta(seconds=2)
TIMEOUT = aiohttp.ClientTimeout(total=4)


def async_setup_notices(hass: HomeAssistant, calls: Calls) -> CALLBACK_TYPE:
    """Look for notices every few seconds."""
    http = async_get_clientsession(hass)
    busy = False

    def speaker() -> str | None:
        """A satellite in a call first, else one that is doing nothing."""
        states = hass.states.async_all("assist_satellite")
        for state in states:
            if state.state in ("idle", "listening") and calls.conversation_id(state.entity_id):
                return state.entity_id
        if calls.calls:
            return None  # mid-sentence: wait
        return next((s.entity_id for s in states if s.state == "idle"), None)

    async def look(_now: datetime) -> None:
        nonlocal busy
        if busy or not (satellite := speaker()):
            return
        busy = True
        try:
            async with http.get(f"{BRAIN}/notices", timeout=TIMEOUT) as resp:
                notices = (await resp.json())["notices"]
            if not notices:
                return
            if calls.line:
                if calls.line.busy(satellite):
                    return  # on a call with Claude: say it afterwards
                calls.line.hold()
            notice = notices[0]
            listen = "then" not in notice
            await hass.services.async_call(
                "assist_satellite",
                "start_conversation" if listen else "announce",
                {
                    "entity_id": satellite,
                    "start_message" if listen else "message": notice["text"],
                },
                blocking=True,
            )
            if calls.line:
                calls.line.hold()
            async with http.post(
                f"{BRAIN}/notices/told", json={"id": notice["id"]}, timeout=TIMEOUT
            ) as resp:
                resp.raise_for_status()
            if calls.line and notice.get("then") == "call":
                await calls.line.call(satellite)
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            LOGGER.debug("No notices from the brain: %s", err)
        except HomeAssistantError as err:
            LOGGER.warning("Could not say a notice on %s: %s", satellite, err)
        finally:
            busy = False

    return async_track_time_interval(hass, look, EVERY)
