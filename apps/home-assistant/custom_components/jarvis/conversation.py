"""The conversation entity: one POST to jarvis-server per turn."""

from typing import Literal

import aiohttp

from homeassistant.components import conversation
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_URL, MATCH_ALL
from homeassistant.core import HomeAssistant
from homeassistant.helpers import intent
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import LOGGER

# jarvis may have to open Jellyfin on the TV before it can answer "metti ...",
# which has taken over ten seconds; past this the speaker says sorry instead.
TIMEOUT = aiohttp.ClientTimeout(total=40)
HISTORY_TURNS = 8


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up the JARVIS agent."""
    async_add_entities([JarvisAgent(entry)])


class JarvisAgent(conversation.ConversationEntity, conversation.AbstractConversationAgent):
    """Hands each sentence, and the few turns before it, to jarvis-server."""

    _attr_has_entity_name = True
    _attr_name = None

    def __init__(self, entry: ConfigEntry) -> None:
        """Initialize the agent."""
        self.entry = entry
        self._url = entry.data[CONF_URL]
        self._attr_unique_id = entry.entry_id

    async def async_added_to_hass(self) -> None:
        """Register as an agent."""
        await super().async_added_to_hass()
        conversation.async_set_agent(self.hass, self.entry, self)

    async def async_will_remove_from_hass(self) -> None:
        """Unregister as an agent."""
        conversation.async_unset_agent(self.hass, self.entry)
        await super().async_will_remove_from_hass()

    @property
    def supported_languages(self) -> list[str] | Literal["*"]:
        """Jarvis answers in Italian whatever it is asked in."""
        return MATCH_ALL

    async def _async_handle_message(
        self,
        user_input: conversation.ConversationInput,
        chat_log: conversation.ChatLog,
    ) -> conversation.ConversationResult:
        """Ask jarvis-server."""
        # The log already ends with this turn's user message; send what came before.
        history = [
            {"role": c.role, "content": c.content}
            for c in chat_log.content[:-1]
            if isinstance(c, (conversation.UserContent, conversation.AssistantContent))
            and c.content
        ][-HISTORY_TURNS:]

        satellite = user_input.satellite_id
        calls = self.entry.runtime_data
        if calls.line.busy(satellite):
            # The wake word started a Claude call; these words are being heard there.
            return self._say(user_input, chat_log, "", False)
        # Reopening the microphone starts a new Home Assistant conversation each time; the
        # call keeps the one it began with, so JARVIS remembers all of it.
        conversation_id = calls.conversation_id(satellite) or chat_log.conversation_id

        try:
            async with async_get_clientsession(self.hass).post(
                f"{self._url}/api/converse",
                json={
                    "text": user_input.text,
                    "history": history,
                    "conversation": conversation_id,
                },
                timeout=TIMEOUT,
            ) as resp:
                resp.raise_for_status()
                reply = await resp.json()
                answer = reply.get("answer") or ""
                listen = bool(reply.get("listen"))
        except (aiohttp.ClientError, TimeoutError, ValueError) as err:
            LOGGER.error("jarvis-server did not answer: %s", err)
            answer = "Scusa, JARVIS non risponde."
            # One failed answer does not end a call.
            listen = calls.conversation_id(satellite) is not None

        if satellite:
            listen = await calls.async_turn(
                satellite, conversation_id, heard=bool(answer), listen=listen
            )
        else:
            listen = False

        return self._say(user_input, chat_log, answer, listen)

    def _say(
        self,
        user_input: conversation.ConversationInput,
        chat_log: conversation.ChatLog,
        answer: str,
        listen: bool,
    ) -> conversation.ConversationResult:
        """The answer, as Home Assistant wants it."""
        chat_log.async_add_assistant_content_without_tools(
            conversation.AssistantContent(agent_id=user_input.agent_id, content=answer)
        )
        response = intent.IntentResponse(language=user_input.language)
        response.async_set_speech(answer)
        return conversation.ConversationResult(
            response=response,
            conversation_id=chat_log.conversation_id,
            # Like a phone call: see call.py.
            continue_conversation=listen,
        )
