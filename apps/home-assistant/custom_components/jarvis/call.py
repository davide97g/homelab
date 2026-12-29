"""Calls: a satellite keeps listening until JARVIS is told to hang up.

Home Assistant ends a run after 15 s without speech and the satellite goes dark. While a
call is on, this opens the microphone again each time, with a silent announcement that
asks for a conversation. A call ends on a goodbye, or CALL_SECONDS after the last words
that were meant for JARVIS. Muting the satellite ends it too: the microphone stays shut.
"""

from dataclasses import dataclass, field
from pathlib import Path
from time import monotonic

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.storage import Store

from .const import DOMAIN, LOGGER
from .line import Line

CALL_SECONDS = 10 * 60
# After a reply the satellite listens again by itself; this is how long it gets.
FOLLOW_UP_SECONDS = 4
# Runs that end sooner than this heard a noise, or speech-to-text is down.
SHORT_RUN_SECONDS = 3
MAX_SHORT_RUNS = 10
SILENCE_URL = "/api/jarvis/static/silence.wav"


@dataclass
class Call:
    """One call on one satellite."""

    conversation_id: str
    last_heard: float
    unsubscribe: CALLBACK_TYPE
    timer: CALLBACK_TYPE | None = None
    opening: bool = False
    listening_since: float = 0
    short_runs: int = 0


@dataclass
class Calls:
    """The calls going on, by satellite entity."""

    hass: HomeAssistant
    calls: dict[str, Call] = field(default_factory=dict)
    # Wake sounds switched off for a call, kept on disk so a restart puts them back.
    muted: dict[str, str] = field(default_factory=dict)
    line: Line | None = None

    def __post_init__(self) -> None:
        """Set up the storage."""
        self.store: Store[dict[str, str]] = Store(self.hass, 1, f"{DOMAIN}.wake_sounds")

    async def async_setup(self) -> None:
        """Serve the silence and load what a restart interrupted."""
        await self.hass.http.async_register_static_paths(
            [StaticPathConfig(SILENCE_URL, str(Path(__file__).parent / "silence.wav"))]
        )
        self.muted = await self.store.async_load() or {}

    def conversation_id(self, satellite: str | None) -> str | None:
        """Return the conversation of the call on this satellite."""
        call = self.calls.get(satellite) if satellite else None
        return call.conversation_id if call else None

    async def async_turn(
        self, satellite: str, conversation_id: str, heard: bool, listen: bool
    ) -> bool:
        """Note a turn. Returns whether the microphone should stay open."""
        call = self.calls.get(satellite)
        now = monotonic()
        if not listen or (call and not heard and now - call.last_heard > CALL_SECONDS):
            await self.async_end(satellite)
            return False
        if call is None:
            if not heard:
                return False
            call = self.calls[satellite] = Call(
                conversation_id,
                now,
                async_track_state_change_event(self.hass, [satellite], self._changed),
            )
            LOGGER.info("Call started on %s", satellite)
            await self._mute_wake_sound(satellite)
        if heard:
            call.last_heard = now
        call.short_runs = 0
        return True

    async def async_end(self, satellite: str) -> None:
        """Hang up."""
        if call := self.calls.pop(satellite, None):
            call.unsubscribe()
            self._cancel_timer(call)
            LOGGER.info("Call ended on %s", satellite)
        await self._restore_wake_sound(satellite)

    async def async_end_all(self) -> None:
        """Hang up everywhere."""
        for satellite in list(self.calls):
            await self.async_end(satellite)

    @callback
    def _cancel_timer(self, call: Call) -> None:
        if call.timer:
            call.timer()
            call.timer = None

    @callback
    def _changed(self, event: Event) -> None:
        satellite = event.data["entity_id"]
        new, old = event.data["new_state"], event.data["old_state"]
        call = self.calls.get(satellite)
        if call is None or (new and old and new.state == old.state):
            return
        self._cancel_timer(call)
        if new is None or new.state == "unavailable":
            self.hass.async_create_task(self.async_end(satellite))
        elif new.state == "listening":
            call.opening = False
            call.listening_since = monotonic()
        elif new.state == "idle":
            delay = FOLLOW_UP_SECONDS
            if old and old.state == "listening":
                # Nobody spoke: nothing else will open the microphone.
                delay = 0.1
                if monotonic() - call.listening_since < SHORT_RUN_SECONDS:
                    call.short_runs += 1
                    delay = 1
                else:
                    call.short_runs = 0

            async def reopen(_now: object) -> None:
                call.timer = None
                await self._reopen(satellite, call)

            call.timer = async_call_later(self.hass, delay, reopen)

    async def _reopen(self, satellite: str, call: Call) -> None:
        if self.calls.get(satellite) is not call:
            return
        if (
            call.opening  # the last try opened nothing: muted
            or call.short_runs > MAX_SHORT_RUNS
            or monotonic() - call.last_heard > CALL_SECONDS
        ):
            await self.async_end(satellite)
            return
        call.opening = True
        if self.line:
            self.line.hold()
        try:
            await self.hass.services.async_call(
                "assist_satellite",
                "start_conversation",
                {
                    "entity_id": satellite,
                    "start_media_id": SILENCE_URL,
                    "preannounce": False,
                },
                blocking=True,
            )
        except (HomeAssistantError, TimeoutError) as err:
            LOGGER.warning("Could not keep the call open on %s: %s", satellite, err)
            if self.calls.get(satellite) is call:
                await self.async_end(satellite)

    def _wake_sound(self, satellite: str) -> str | None:
        registry = er.async_get(self.hass)
        entry = registry.async_get(satellite)
        if entry is None or entry.device_id is None:
            return None
        return next(
            (
                e.entity_id
                for e in er.async_entries_for_device(registry, entry.device_id)
                if e.domain == "select" and e.entity_id.endswith("_wake_sound")
            ),
            None,
        )

    async def _mute_wake_sound(self, satellite: str) -> None:
        """Without this every reopening plays the tone, four times a minute."""
        select = self._wake_sound(satellite)
        state = self.hass.states.get(select) if select else None
        if state and state.state not in ("Off", "unavailable", "unknown"):
            self.muted[satellite] = state.state
            await self.store.async_save(self.muted)
            await self._select(select, "Off")

    async def _restore_wake_sound(self, satellite: str) -> None:
        select = self._wake_sound(satellite)
        if satellite in self.muted and select and await self._select(
            select, self.muted[satellite]
        ):
            del self.muted[satellite]
            await self.store.async_save(self.muted)

    async def _select(self, entity_id: str, option: str) -> bool:
        state = self.hass.states.get(entity_id)
        if state is None or state.state == "unavailable":
            return False
        try:
            await self.hass.services.async_call(
                "select",
                "select_option",
                {"entity_id": entity_id, "option": option},
                blocking=True,
            )
        except HomeAssistantError as err:
            LOGGER.warning("Could not set %s to %s: %s", entity_id, option, err)
            return False
        return True
