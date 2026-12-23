#!/bin/sh
# Editorial 1280x800 Chrome Web Store screenshots in Warm Daylight Studio style.
# Runs automatically against tools/preview/server.mjs.
set -e
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="$ROOT/store-listing/screenshots"
BASE=http://127.0.0.1:8766
mkdir -p "$OUT"

enc() { node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$1"; }
shot() {
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=1280,800 \
    --blink-settings=preferredColorScheme=1 --force-prefers-reduced-motion --virtual-time-budget=8000 \
    --screenshot="$OUT/$1.png" "$BASE$2" >/dev/null 2>&1
  echo "Captured $1.png"
}

shot 1-intercept "/tools/preview/frame.html?mode=page&src=$(enc '/intercept/intercept.html')&kicker=$(enc 'The pause')&title=$(enc 'Pause before tab eight.')&sub=$(enc 'At your limit, a calm screen holds the link. Shelve it safely, or swap it for an open tab.')&target=$(enc 'https://www.youtube.com/watch?v=8mQ2xJtK3vE')&titleParam=$(enc 'How Linear builds product')&s=$(enc '{"seenIntercept":true}')&fill=$(enc 'intent:checking one clip for the launch draft')"

shot 2-shelf "/tools/preview/frame.html?mode=popup&src=$(enc '/popup/popup.html')&kicker=$(enc 'Safe GTD Shelf')&title=$(enc 'Nothing is ever lost.')&sub=$(enc 'Organize deferred tabs across Today, Snoozed, and Someday, or mirror straight to Obsidian Markdown.')&s=$(enc '{"weekLog":[]}')"

shot 3-gate "/tools/preview/frame.html?mode=page&src=$(enc '/options/options.html')&kicker=$(enc 'Asymmetric Friction')&title=$(enc 'Loosening takes one slow minute.')&sub=$(enc 'Tightening is instant. Raising your cap shows your own commitment around six calm breaths.')&fill=cap:12&click=saveBtn"

shot 4-week "/tools/preview/frame.html?mode=popup&src=$(enc '/popup/popup.html')&kicker=$(enc 'Your week')&title=$(enc 'See the pauses that held.')&sub=$(enc 'Pauses, shelved links and your busiest hours, counted only on your device.')&s=$(enc '{"queue":[]}')"

shot 5-cap "/tools/preview/frame.html?mode=page&scale=0.78&src=$(enc '/welcome/welcome.html')&kicker=$(enc '60-Second Setup')&title=$(enc 'Pick a number. Hold the line.')&sub=$(enc 'Start at 7 or ease down from 15 one tab per day. Zero accounts, zero telemetry by default.')&s=$(enc '{"onboarded":false,"onboardStep":"cap"}')"

"$CHROME" --headless=new --disable-gpu --hide-scrollbars --window-size=1200,630 \
  --blink-settings=preferredColorScheme=1 --force-prefers-reduced-motion --virtual-time-budget=8000 \
  --screenshot="$ROOT/store-listing/promo/og-cover-1200x630.png" "$BASE/tools/preview/og.html" >/dev/null 2>&1
cp "$ROOT/store-listing/promo/og-cover-1200x630.png" "$ROOT/site/images/og-cover.png"
echo "Captured og-cover"
