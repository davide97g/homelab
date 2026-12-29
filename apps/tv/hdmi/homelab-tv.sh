#!/bin/sh
# The house page (jarvis-server /tv/) full screen on the mini PC's HDMI output, in davide's
# GNOME session (GDM autologin). Started on demand: systemctl --user start homelab-tv
set -eu
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"
if [ ! -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]; then
	echo "no graphical session on the HDMI output ($XDG_RUNTIME_DIR/$WAYLAND_DISPLAY missing): GDM autologin?" >&2
	exit 1
fi
# No blanking or lock screen while the TV is on.
gsettings set org.gnome.desktop.session idle-delay 0 || true
gsettings set org.gnome.desktop.screensaver lock-enabled false || true
# Its own profile: the desktop Chrome stays separate, and the Cinema, Memories and Cassette
# logins made on the TV survive. Spatial navigation lets the arrows walk the links of the
# pages opened from here, which were made for a mouse.
# The DevTools port, on 127.0.0.1 only, is how jarvis-server presses the remote's keys here.
# shellcheck disable=SC2086
exec google-chrome --user-data-dir="$HOME/homelab-tv/profile" --ozone-platform=wayland \
	--kiosk --no-first-run --no-default-browser-check --password-store=basic \
	--disable-session-crashed-bubble --autoplay-policy=no-user-gesture-required \
	--remote-debugging-port=9333 --enable-spatial-navigation ${TV_CHROME_FLAGS:-} "${TV_URL:-http://localhost:8787/tv/}"
