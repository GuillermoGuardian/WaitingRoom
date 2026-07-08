#!/usr/bin/env bash
#
# queue-autoscale.sh — Enable/disable the Fastly waiting room based on the
# real-time request rate of the VCL CDN service, with hysteresis to avoid flapping.
#
# It reads the Real-time Analytics API for the VCL service and flips the
# `enabled` key in the `waiting_room` edge dictionary. Edge dictionary items
# update live on the active version — no clone/activate needed, propagates in seconds.
#
#   requests/s >= HIGH_RPS                    -> set enabled = 1  (queue ON)
#   requests/s <  LOW_RPS for COOLDOWN ticks   -> set enabled = 0  (queue OFF)
#   between LOW and HIGH                        -> hold current state
#
# The token is NEVER hardcoded. It is read from $FASTLY_API_TOKEN, or from the
# Fastly CLI via `fastly auth token --quiet`.
#
# Usage:
#   ./queue-autoscale.sh                 # run continuously
#   ./queue-autoscale.sh --once          # evaluate a single tick and exit
#   HIGH_RPS=800 LOW_RPS=300 ./queue-autoscale.sh
#   SOURCE=historical ./queue-autoscale.sh   # use delayed historical stats instead of realtime
#
set -euo pipefail

# ── Configuration ────────────────────────────────────────────────────────────
SERVICE_ID="${SERVICE_ID:-j7A6BKuxBI8eVewWIvDC47}"   # VCL service (LATAM SE Demo)
DICT_ID="${DICT_ID:-Sdb8Dif3PFNqakDXF7YzS3}"          # waiting_room dictionary
DICT_KEY="${DICT_KEY:-enabled}"

HIGH_RPS="${HIGH_RPS:-500}"        # turn queue ON at/above this requests/s
LOW_RPS="${LOW_RPS:-200}"          # candidate to turn OFF below this requests/s
COOLDOWN="${COOLDOWN:-5}"          # consecutive low ticks required before OFF
POLL_INTERVAL="${POLL_INTERVAL:-10}"   # seconds between evaluations
SOURCE="${SOURCE:-realtime}"       # realtime | historical

API="https://api.fastly.com"
RT="https://rt.fastly.com"

# ── Token (env first, then CLI --quiet; never printed) ───────────────────────
TOKEN="${FASTLY_API_TOKEN:-}"
if [[ -z "$TOKEN" ]]; then
  TOKEN="$(fastly auth token --quiet 2>/dev/null || true)"
fi
if [[ -z "$TOKEN" ]]; then
  echo "ERROR: no API token. Set FASTLY_API_TOKEN or run 'fastly auth login'." >&2
  exit 1
fi

log() { printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }

# Average requests/s over the last RT_WINDOW seconds.
#
# We deliberately query a *past* window (Timestamp - RT_WINDOW) rather than the
# live edge. Polling the live cursor makes rt.fastly.com long-poll — on an idle
# service that blocks ~60s per call and stalls the loop. A past window returns the
# available buckets immediately (empty => 0 rps), so ticks stay on schedule.
RT_WINDOW="${RT_WINDOW:-10}"

rps_realtime() {
  local now body
  now="$(curl -s --max-time 8 -H "Fastly-Key: $TOKEN" "$RT/v1/channel/$SERVICE_ID/ts/0" \
    | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("Timestamp",""))
except Exception: print("")')"
  [[ -z "$now" ]] && { echo "-1"; return; }
  body="$(curl -s --max-time 8 -H "Fastly-Key: $TOKEN" "$RT/v1/channel/$SERVICE_ID/ts/$(( now - RT_WINDOW ))")" \
    || { echo "-1"; return; }
  printf '%s' "$body" | python3 -c '
import json,sys
try: d=json.load(sys.stdin)
except Exception: print("-1"); sys.exit(0)
data=d.get("Data",[])
if not data: print("0"); sys.exit(0)
total=sum(e.get("aggregated",{}).get("requests",0) for e in data)
print(int(round(total/len(data))))
'
}

# Historical fallback: last fully-recorded minute (delayed ~1-2 min).
rps_historical() {
  curl -s -H "Fastly-Key: $TOKEN" \
    "$API/stats/service/$SERVICE_ID?by=minute&from=5%20minutes%20ago" \
    | python3 -c '
import json,sys
try: d=json.load(sys.stdin)
except Exception: print("-1"); sys.exit(0)
data=d.get("data",[])
if not data: print("0"); sys.exit(0)
print(int(round(data[-1].get("requests",0)/60)))
'
}

current_rps() {
  if [[ "$SOURCE" == "historical" ]]; then
    rps_historical
  else
    rps_realtime
  fi
}

current_flag() {
  curl -s -H "Fastly-Key: $TOKEN" \
    "$API/service/$SERVICE_ID/dictionary/$DICT_ID/item/$DICT_KEY" 2>/dev/null \
    | python3 -c 'import json,sys
try: print(json.load(sys.stdin).get("item_value",""))
except Exception: print("")'
}

set_flag() {
  curl -s -o /dev/null -w "%{http_code}" -X PUT \
    -H "Fastly-Key: $TOKEN" \
    --data-urlencode "item_value=$1" \
    "$API/service/$SERVICE_ID/dictionary/$DICT_ID/item/$DICT_KEY"
}

low_count=0

evaluate() {
  local rps flag
  rps="$(current_rps)"
  if [[ -z "$rps" || "$rps" == "-1" ]]; then log "WARN: could not fetch stats"; return; fi
  flag="$(current_flag)"
  log "rps=${rps} enabled=${flag} low_count=${low_count} (HIGH=${HIGH_RPS} LOW=${LOW_RPS})"

  if (( rps >= HIGH_RPS )); then
    low_count=0
    if [[ "$flag" != "1" ]]; then
      log "SURGE: ${rps} rps >= ${HIGH_RPS} -> queue ON (HTTP $(set_flag 1))"
    fi
  elif (( rps < LOW_RPS )); then
    low_count=$(( low_count + 1 ))
    if (( low_count >= COOLDOWN )) && [[ "$flag" != "0" ]]; then
      log "CALM: ${rps} rps < ${LOW_RPS} for ${low_count} ticks -> queue OFF (HTTP $(set_flag 0))"
      low_count=0
    fi
  else
    low_count=0
  fi
}

if [[ "${1:-}" == "--once" ]]; then
  evaluate
  exit 0
fi

log "Starting autoscaler: service=$SERVICE_ID key=$DICT_KEY source=$SOURCE interval=${POLL_INTERVAL}s"
while true; do
  evaluate || true
  sleep "$POLL_INTERVAL"
done
