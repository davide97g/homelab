"""JARVIS as a Home Assistant conversation agent.

Home Assistant does the listening and the speaking (Parakeet, Piper); this hands the
words in between to jarvis-server on the same box, which owns the model and the tools
(TV, Jellyfin, homelab status). See apps/home-assistant/README.md.
"""

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant

from .api import TodoView, WeatherView
from .call import Calls
from .line import Line
from .notices import async_setup_notices

PLATFORMS = [Platform.CONVERSATION]


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up JARVIS from a config entry."""
    entry.runtime_data = Calls(hass)
    await entry.runtime_data.async_setup()
    line = entry.runtime_data.line = Line(hass)
    entry.async_on_unload(line.async_start())
    hass.http.register_view(TodoView())
    hass.http.register_view(WeatherView())
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(async_setup_notices(hass, entry.runtime_data))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload a config entry."""
    await entry.runtime_data.async_end_all()
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
