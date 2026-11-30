#!/usr/bin/env bash
# Serves the browser build over HTTPS on the LAN and relays the game WebSocket
# through the same port (tools/website_server.py). Prints a ready-made join link.
#
#   tools/serve_website.sh [--port 8443] [--no-tls] [--bind 127.0.0.1]
#   (also shipped inside dist/website/, where it serves the files next to it)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB_DIR="${WEB_DIR:-$HERE}"
[ -f "$WEB_DIR/index.html" ] || WEB_DIR="$HERE/../build/web"
if [ ! -f "$WEB_DIR/index.html" ]; then
  echo "No website build found - run tools/export_builds.sh first."; exit 1
fi
exec python3 "$HERE/website_server.py" --web-dir "$WEB_DIR" --game-port "${GAME_PORT:-7777}" --link-suffix "${LINK_SUFFIX:-}" "$@"
