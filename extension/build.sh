#!/usr/bin/env bash
# Build the KinGuard Chrome extension (Manifest V3).
#
# The popup is the same React app as the web frontend, bundled into
# extension/app/ from a fresh `npm run build`. The web app stays the
# hackathon submission frontend (one-command run on localhost:5173);
# the extension is the same UI in the browser toolbar.
#
# Usage:
#   ./build.sh            # builds frontend, copies dist -> app/
#   ./build.sh --no-build # reuse an existing frontend/dist
set -euo pipefail
cd "$(dirname "$0")"

if [ "${1:-}" != "--no-build" ]; then
  (cd ../frontend && npm run build)
fi

rm -rf app
mkdir -p app
cp -r ../frontend/dist/. app/
# The Vite build uses absolute /assets/ paths; inside the extension they
# must be relative to the popup page.
sed -i 's|src="/assets/|src="./assets/|g; s|href="/assets/|href="./assets/|g' app/index.html

python3 -c "import json; json.load(open('manifest.json')); print('manifest.json: valid JSON')"
test -f app/index.html && test -d app/assets
# The popup must load assets relatively, not from /assets/ on a web server.
grep -q './assets/' app/index.html || { echo 'popup still references absolute /assets/ paths' >&2; exit 1; }
echo "Popup files: $(find app -type f | wc -l), $(du -sh app | cut -f1)" 
echo "Extension built in extension/app/. Load it in Chrome:"
echo "  chrome://extensions -> Developer mode -> Load unpacked -> this folder"
