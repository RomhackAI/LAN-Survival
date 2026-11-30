#!/usr/bin/env bash
# One-command game night. Starts a dedicated headless game server (port 7777)
# and the website. Everyone - including you - plays through the printed link
# in a browser; nobody installs anything.
#
#   tools/host_website_game.sh [--seed=4242] [--time=20]      LAN only (HTTPS, self-signed)
#   tools/host_website_game.sh --tunnel [--seed=4242]         ANYWHERE: public https link via Cloudflare
#   tools/host_website_game.sh --tunnel --site=https://lan-s.rhack.workers.dev
#         ... also prints a join link for a permanently hosted website (see README: Cloudflare Workers)
#
# --tunnel needs `cloudflared` (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
# A public game gets a random room code; only people with the link can join.
set -u
cd "$(dirname "$0")/.."
TUNNEL=0
CODE=""
SITE=""
GAME_ARGS=()
for a in "$@"; do
  case "$a" in
    --tunnel) TUNNEL=1 ;;
    --code=*) CODE="${a#--code=}" ;;
    --site=*) SITE="${a#--site=}" ;;
    *) GAME_ARGS+=("$a") ;;
  esac
done
if [ "$TUNNEL" -eq 1 ]; then
  if [ -z "$CODE" ]; then
    CODE="$(tr -dc 'A-HJ-NP-Z2-9' < /dev/urandom 2>/dev/null | head -c 5)"
    [ -z "$CODE" ] && CODE="GAME$((RANDOM % 900 + 100))"
  fi
  GAME_ARGS+=("--code=$CODE")
fi
SERVER=""
for c in dist/LAN-Survival-Linux build/linux/LAN-Survival.x86_64 "$HOME/godot/Godot_v4.4.1-stable_linux.x86_64" godot; do
  if [ -x "$c" ] || command -v "$c" >/dev/null 2>&1; then SERVER="$c"; break; fi
done
if [ -z "$SERVER" ]; then
  echo "No game build found - run tools/export_builds.sh first (or install Godot)."; exit 1
fi
mkdir -p build
case "$SERVER" in
  *LAN-Survival*) "$SERVER" --headless ++ --host --dedicated "${GAME_ARGS[@]}" > build/server.log 2>&1 & ;;
  *)              "$SERVER" --headless --path . ++ --host --dedicated "${GAME_ARGS[@]}" > build/server.log 2>&1 & ;;
esac
PIDS=($!)
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null; done; echo; echo "Game server and website stopped."; exit 0; }
trap cleanup INT TERM
sleep 3
echo "Dedicated game server running (pid ${PIDS[0]}, log: build/server.log)."

if [ "$TUNNEL" -eq 1 ]; then
  command -v cloudflared >/dev/null 2>&1 || { echo "cloudflared not found - install it or run without --tunnel."; cleanup; }
  WEB_PORT=""
  for p in 8091 8092 8093 8094; do
    if ! (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null; then WEB_PORT=$p; break; else exec 3>&-; fi
  done
  python3 tools/website_server.py --no-tls --bind 127.0.0.1 --port "$WEB_PORT" --quiet > build/website.log 2>&1 &
  PIDS+=($!)
  cloudflared tunnel --url "http://127.0.0.1:$WEB_PORT" > build/tunnel.log 2>&1 &
  PIDS+=($!)
  echo "Requesting a public link from Cloudflare ..."
  URL=""
  for i in $(seq 1 30); do
    sleep 2
    URL="$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' build/tunnel.log 2>/dev/null | head -1)"
    [ -n "$URL" ] && break
  done
  if [ -z "$URL" ]; then
    echo "No tunnel URL yet - see build/tunnel.log"
  else
    HOST_NAME="${URL#https://}"
    echo "======================================================================"
    if [ -n "$SITE" ]; then
      echo "  Permanent website + this session's game - anyone, anywhere:"
      echo "        ${SITE%/}/?join=wss://${HOST_NAME}&code=${CODE}"
    fi
    echo "  Anyone, anywhere, with this link plays in a browser:"
    echo "        ${URL}/?join=wss://${HOST_NAME}&code=${CODE}"
    echo "  Room code: ${CODE}   (desktop players: JOIN GAME, address wss://${HOST_NAME}, code ${CODE})"
    echo "  You on this PC (no detour through the internet):"
    echo "        http://localhost:${WEB_PORT}/?join=localhost&code=${CODE}"
    echo "  (logs: build/tunnel.log, build/website.log, build/server.log - Ctrl+C stops all)"
    echo "======================================================================"
  fi
  wait "${PIDS[-1]}"
else
  if [ -n "$CODE" ]; then export LINK_SUFFIX="&code=${CODE}"; fi
  WEB_DIR="${WEB_DIR:-build/web}" tools/serve_website.sh
fi
