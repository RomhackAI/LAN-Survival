#!/bin/bash
# Run the integration suites in turn and summarise. About half an hour for all of them.
#   tools/run_suites.sh                 everything, including the single-file build
#   tools/run_suites.sh smoke village   only the suites named (see the list below)
# Each run gets a port of its own, so this can share the machine with other runs.
cd "$(dirname "$0")/.." || exit 2
port=${WS_TEST_PORT:-8970}
mkdir -p /tmp/opencode
fail=0
names="$*"

wants() { [ -z "$names" ] || case " $names " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

run() {   # label, file, args...
    local label="$1" file="$2"; shift 2
    port=$((port + 1))
    local log="/tmp/opencode/suite_$label.log"
    if WS_TEST_PORT=$port timeout 1200 python3 "$file" "$@" > "$log" 2>&1; then
        echo "[ok]   $label: $(grep -c '^\[ok\]' "$log") checks"
    else
        echo "[FAIL] $label: $(grep -c '^\[FAIL\]' "$log") failed - $log"
        grep -n "FAIL\|JS-ERROR\|probe error\|Traceback\|Error" "$log" | head -12
        fail=1
    fi
}

for f in js/*.js; do node --check "$f" || { echo "[FAIL] syntax: $f"; fail=1; }; done
echo "[ok]   syntax: every js file parses"

if wants smoke; then run smoke tools/smoke_test.py; fi
if wants single; then
    python3 tools/build_single.py | tail -1
    run smoke-single tools/smoke_test.py --page=websurvival.html
    run playability-single tools/playability_test.py --page=websurvival.html
fi
if wants playability; then run playability tools/playability_test.py; fi
if wants village; then
    for seed in 4242 777 1; do run "village-$seed" tools/village_test.py "--seed=$seed"; done
fi
if wants structure; then
    for seed in 1 777; do run "structure-$seed" tools/structure_test.py "--seed=$seed"; done
fi
if wants looks; then
    for t in tools/looks_*_test.py; do
        [ -e "$t" ] || continue
        run "$(basename "$t" .py)" "$t"
    done
fi
if [ -z "$names" ]; then
    # everything not named above: the per-area suites, if there are any
    for t in tools/looks_*_test.py; do
        [ -e "$t" ] || continue
        run "$(basename "$t" .py)" "$t"
    done
fi

if [ $fail = 0 ]; then echo "RESULT: ALL PASSED"; else echo "RESULT: FAILURES"; fi
exit $fail
