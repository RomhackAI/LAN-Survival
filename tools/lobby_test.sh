#!/usr/bin/env bash
# Headless test of the server browser: a host lists a PUBLIC game in the
# registry, a client finds it in the list and joins it, the host leaves and the
# entry disappears. Uses the real registry (Network.LOBBY_API).
set -u
cd "$(dirname "$0")/.."
GODOT="${1:-}"
if [ -z "$GODOT" ]; then
  for c in godot "$HOME/godot/Godot_v4.4.1-stable_linux.x86_64"; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then GODOT="$c"; break; fi
  done
fi
API="${LOBBY_API:-https://lan-s.rhack.workers.dev/api/lobbies}"
PORT=${PORT:-7822}
OUT=/tmp/opencode/lobby_test; rm -rf "$OUT"; mkdir -p "$OUT"
"$GODOT" --headless --path . ++ --host --public --port=$PORT --name=PubHost --quit-after=32 > "$OUT/host.log" 2>&1 &
HOST_PID=$!
sleep 5
echo "--- registry after the host started (subnet $(hostname -I | tr ' ' '\n' | grep '^192\.168\.' | head -1 | cut -d. -f1-3)):"
curl -s "$API?version=1&subnet=$(hostname -I | tr ' ' '\n' | grep '^192\.168\.' | head -1 | cut -d. -f1-3)" | python3 -c "import sys,json; print([ (l['name'], l['scope'], l['address']) for l in json.load(sys.stdin)['lobbies']])"
"$GODOT" --headless --path . ++ --join-lobby --port=$PORT --name=LobbyClient --bot --quit-after=8 > "$OUT/client.log" 2>&1
wait $HOST_PID
echo "--- client:"; grep -a -E "^\[|ERROR" "$OUT/client.log" | head -6
echo "--- host:"; grep -a -E "NET\]|joined|ERROR" "$OUT/host.log" | head -8
sleep 2
echo "--- registry after the host left:"
curl -s "$API?version=1&subnet=$(hostname -I | tr ' ' '\n' | grep '^192\.168\.' | head -1 | cut -d. -f1-3)" | python3 -c "import sys,json; print([l['name'] for l in json.load(sys.stdin)['lobbies']])"
if grep -aq "LobbyClient) joined" "$OUT/host.log"; then echo "RESULT: PASS"; else echo "RESULT: FAIL"; fi
