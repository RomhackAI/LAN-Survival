#!/usr/bin/env bash
# One-command game night. Starts a dedicated headless game server (port 7777)
# and the website. Everyone - including you - plays through the printed link
# in a browser; nobody installs anything.
#
#   tools/host_website_game.sh [--seed=4242] [--time=20]      LAN only (HTTPS, self-signed)
#   tools/host_website_game.sh --tunnel [--seed=4242]         ANYWHERE: public https link via Cloudflare
#   tools/host_website_game.sh --public ...                   list the game in the server browser (no room code)
#   tools/host_website_game.sh --tunnel --public --site=https://lan-s.rhack.workers.dev
#
# Without --public the game is private: a random room code is required (tunnel)
# or the address is simply not listed (LAN).
# --tunnel needs `cloudflared` (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
set -u
cd "$(dirname "$0")/.."
TUNNEL=0
PUBLIC=0
CODE=""
SITE=""
GAME_ARGS=()
for a in "$@"; do
  case "$a" in
    --tunnel) TUNNEL=1 ;;
    --public) PUBLIC=1 ;;
    --code=*) CODE="${a#--code=}" ;;
    --site=*) SITE="${a#--site=}" ;;
    *) GAME_ARGS+=("$a") ;;
  esac
done
GAME_PORT=7777
for a in "${GAME_ARGS[@]}"; do case "$a" in --port=*) GAME_PORT="${a#--port=}";; esac; done
if [ "$PUBLIC" -eq 1 ]; then
  GAME_ARGS+=("--public")           # listed in the server browser, no room code
else
  if [ "$TUNNEL" -eq 1 ]; then
    [ -z "$CODE" ] && CODE="$(tr -dc 'A-HJ-NP-Z2-9' < /dev/urandom 2>/dev/null | head -c 5)"
    [ -z "$CODE" ] && CODE="GAME$((RANDOM % 900 + 100))"
    GAME_ARGS+=("--code=$CODE")
  fi
fi
SERVER=""
for c in dist/LAN-Survival-Linux build/linux/LAN-Survival.x86_64 "$HOME/godot/Godot_v4.4.1-stable_linux.x86_64" godot; do
  if [ -x "$c" ] || command -v "$c" >/dev/null 2>&1; then SERVER="$c"; break; fi
done
if [ -z "$SERVER" ]; then
  echo "No game build found - run tools/export_builds.sh first (or install Godot)."; exit 1
fi
mkdir -p build
LAN_IP="$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)' | head -1)"
[ -z "$LAN_IP" ] && LAN_IP="127.0.0.1"
WEB_PORT="${WEB_PORT:-8443}"
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; echo; echo "Game server and website stopped."; exit 0; }
trap cleanup INT TERM

start_server() {   # $1 = address players use, $2 = address for browser players ("" = none)
  local extra=()
  [ -n "$1" ] && extra+=("--address=$1")
  [ -n "$2" ] && extra+=("--web-address=$2")
  case "$SERVER" in
    *LAN-Survival*) "$SERVER" --headless ++ --host --dedicated "${GAME_ARGS[@]}" "${extra[@]}" > build/server.log 2>&1 & ;;
    *)              "$SERVER" --headless --path . ++ --host --dedicated "${GAME_ARGS[@]}" "${extra[@]}" > build/server.log 2>&1 & ;;
  esac
  PIDS+=($!)
  echo "Dedicated game server running (pid $!, log: build/server.log)."
}

if [ "$TUNNEL" -eq 1 ]; then
  command -v cloudflared >/dev/null 2>&1 || { echo "cloudflared not found - install it or run without --tunnel."; exit 1; }
  TUNNEL_WEB_PORT=""
  for p in 8091 8092 8093 8094; do
    if ! (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null; then TUNNEL_WEB_PORT=$p; break; else exec 3>&-; fi
  done
  python3 tools/website_server.py --no-tls --bind 127.0.0.1 --port "$TUNNEL_WEB_PORT" --quiet > build/website.log 2>&1 &
  PIDS+=($!)
  rm -f build/tunnel.log
  cloudflared tunnel --url "http://127.0.0.1:$TUNNEL_WEB_PORT" > build/tunnel.log 2>&1 &
  PIDS+=($!)
  echo "Requesting a public link from Cloudflare ..."
  URL=""
  for i in $(seq 1 30); do
    sleep 2
    URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' build/tunnel.log 2>/dev/null | head -1)"
    [ -n "$URL" ] && break
  done
  HOST_NAME="${URL#https://}"
  start_server "wss://${HOST_NAME}" ""      # the server needs the tunnel address to list itself
  echo "======================================================================"
  if [ -n "$SITE" ]; then
    echo "  Permanent website + this session's game - anyone, anywhere:"
    echo "        ${SITE%/}/?join=wss://${HOST_NAME}${CODE:+&code=${CODE}}"
  fi
  echo "  Anyone, anywhere, with this link plays in a browser:"
  echo "        ${URL}/?join=wss://${HOST_NAME}${CODE:+&code=${CODE}}"
  if [ "$PUBLIC" -eq 1 ]; then
    echo "  PUBLIC: the game is listed in everyone's server browser (no code needed)."
  else
    echo "  Room code: ${CODE}   (desktop players: JOIN GAME, address wss://${HOST_NAME}, code ${CODE})"
  fi
  echo "  You on this PC (no detour through the internet):"
  echo "        http://localhost:${TUNNEL_WEB_PORT}/?join=localhost${CODE:+&code=${CODE}}"
  echo "  (logs: build/tunnel.log, build/website.log, build/server.log - Ctrl+C stops all)"
  echo "======================================================================"
  wait "${PIDS[-1]}"
else
  if [ "$PUBLIC" -eq 1 ]; then
    start_server "ws://${LAN_IP}:${GAME_PORT}" "wss://${LAN_IP}:${WEB_PORT}"
    export LINK_SUFFIX=""
  else
    start_server "" ""
    [ -n "$CODE" ] && export LINK_SUFFIX="&code=${CODE}"
  fi
  if [ "$PUBLIC" -eq 1 ]; then
    echo "PUBLIC: the game is listed in the server browser of everyone on this network (${LAN_IP})."
  fi
  WEB_DIR="${WEB_DIR:-build/web}" tools/serve_website.sh --port "$WEB_PORT"
fi
