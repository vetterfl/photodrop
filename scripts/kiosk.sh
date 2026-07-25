#!/usr/bin/env bash
# Launch the slideshow fullscreen in a kiosk browser on the party display.
# Usage: scripts/kiosk.sh [url]   (default: http://localhost:3000/slideshow/)
set -euo pipefail

URL="${1:-http://localhost:3000/slideshow/}"

# Keep the display awake. The slideshow can't rely on the browser Wake Lock API:
# that needs a secure context (HTTPS or localhost), and the Pi kiosk usually
# points at a plain-http LAN host, where the API silently no-ops. So disable
# blanking / power management at the OS level here instead.
disable_blanking() {
  # X11: turn off screensaver, blanking and DPMS power-off.
  if [ -n "${DISPLAY:-}" ] && command -v xset >/dev/null 2>&1; then
    xset s off || true
    xset s noblank || true
    xset -dpms || true
  fi
  # Wayland (labwc/wayfire on Pi OS Bookworm): disable output idle timeout.
  if [ -n "${WAYLAND_DISPLAY:-}" ] && command -v swayidle >/dev/null 2>&1; then
    pkill -x swayidle 2>/dev/null || true
  fi
}

if [ "$(uname)" = "Darwin" ]; then
  # macOS: open Chrome in kiosk mode. Esc or Cmd-Q to exit.
  open -na "Google Chrome" --args \
    --kiosk "$URL" \
    --autoplay-policy=no-user-gesture-required \
    --disable-features=Translate \
    --disable-infobars
  exit 0
fi

disable_blanking

# On a Wayland session (Pi OS Bookworm labwc/wayfire) Chromium otherwise defaults
# to the X11 ozone backend and dies with "Missing X server or $DISPLAY". Force the
# Wayland backend when we're in a Wayland session.
platform=()
[ -n "${WAYLAND_DISPLAY:-}" ] && platform=(--ozone-platform=wayland)

for browser in chromium chromium-browser google-chrome google-chrome-stable; do
  if command -v "$browser" >/dev/null 2>&1; then
    exec "$browser" --kiosk "$URL" --noerrdialogs --disable-infobars \
      --autoplay-policy=no-user-gesture-required \
      --disable-features=Translate --incognito "${platform[@]}"
  fi
done

echo "No Chrome/Chromium found. Open $URL fullscreen manually." >&2
exit 1
