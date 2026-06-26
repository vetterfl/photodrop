#!/usr/bin/env bash
# Launch the slideshow fullscreen in a kiosk browser on the party display.
# Usage: scripts/kiosk.sh [url]   (default: http://localhost:3000/slideshow/)
set -euo pipefail

URL="${1:-http://localhost:3000/slideshow/}"

if [ "$(uname)" = "Darwin" ]; then
  # macOS: open Chrome in kiosk mode. Esc or Cmd-Q to exit.
  open -na "Google Chrome" --args \
    --kiosk "$URL" \
    --autoplay-policy=no-user-gesture-required \
    --disable-features=Translate \
    --disable-infobars
  exit 0
fi

for browser in chromium chromium-browser google-chrome google-chrome-stable; do
  if command -v "$browser" >/dev/null 2>&1; then
    exec "$browser" --kiosk "$URL" --noerrdialogs --disable-infobars \
      --autoplay-policy=no-user-gesture-required
  fi
done

echo "No Chrome/Chromium found. Open $URL fullscreen manually." >&2
exit 1
