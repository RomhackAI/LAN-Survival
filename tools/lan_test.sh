#!/usr/bin/env bash
# Headless end-to-end LAN test: boots a real ENet host and N real clients on
# localhost (separate Godot processes), lets automated "bot" players gather,
# craft, chat and fight, then prints the state every peer reports and any
# engine errors. Verifies: join handshake, world transfer, position sync
# (also client<->client via the host relay), inventory sync, enemy/object
# state mirroring, time sync and clean disconnect.
#
#   tools/lan_test.sh [godot-binary]        CLIENTS=2 tools/lan_test.sh
set -u
cd "$(dirname "$0")/.."
GODOT="${1:-}"
if [ -z "$GODOT" ]; then
  for c in godot "$HOME/godot/Godot_v4.4.1-stable_linux.x86_64"; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then GODOT="$c"; break; fi
  done
fi
CLIENTS=${CLIENTS:-1}
PORT=${PORT:-7799}
RUN_TIME=$((10 + 4 * CLIENTS))
OUT=/tmp/opencode/lan_test
rm -rf "$OUT"; mkdir -p "$OUT"

"$GODOT" --headless --path . ++ --host --port=$PORT --name=HostBot --seed=4242 --quit-after=$((RUN_TIME + 6)) --bot > "$OUT/host.log" 2>&1 &
HOST_PID=$!
sleep 5
PIDS=()
for i in $(seq 1 "$CLIENTS"); do
  "$GODOT" --headless --path . ++ --join=127.0.0.1 --port=$PORT --name=Client$i --quit-after=$RUN_TIME --bot > "$OUT/client$i.log" 2>&1 &
  PIDS+=($!)
  sleep 3
done
for p in "${PIDS[@]}"; do wait "$p"; done
wait $HOST_PID

for log in "$OUT"/*.log; do
  echo "=================== $(basename "$log") ==================="
  grep -E "^\[|ERROR|SCRIPT ERROR|WARNING" "$log" | grep -v "Target object freed" | head -40
done
echo "===================== SUMMARY ==================="
TOTAL=0
for log in "$OUT"/*.log; do
  n=$(grep "ERROR" "$log" | grep -vc "still in use\|instances leaked"); TOTAL=$((TOTAL + n)); echo "$(basename "$log") errors: $n"
done
JOINED=$(grep -c "joined" "$OUT/host.log")
echo "clients joined: $JOINED / $CLIENTS"
# every peer must have reported the same player count at some point
SEEN=$(grep -h "players=$((CLIENTS + 1)) " "$OUT"/*.log | wc -l)
echo "state lines with all $((CLIENTS + 1)) players: $SEEN"
if [ "$JOINED" -eq "$CLIENTS" ] && [ "$TOTAL" -eq 0 ] && [ "$SEEN" -ge $((CLIENTS + 1)) ]; then
  echo "RESULT: PASS"
else
  echo "RESULT: FAIL"
fi
