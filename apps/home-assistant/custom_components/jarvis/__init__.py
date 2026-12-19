"""JARVIS as a Home Assistant conversation agent.

Home Assistant does the listening and the speaking (Parakeet, Piper); this hands the
words in between to jarvis-server on the same box, which owns the model and the tools
(TV, Jellyfin, homelab status). See apps/home-assistant/README.md.
"""

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

PLATFORMS = [Platform.CONVERSATION]


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up JARVIS from a config entry."""
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
