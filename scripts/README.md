# Queue Autoscaler

`queue-autoscale.sh` automatically enables or disables the waiting room based on
the real-time request rate of a Fastly **VCL** service, by flipping an entry in an
[edge dictionary](https://developer.fastly.com/reference/api/dictionaries/dictionary-item/).

This is a companion to the Compute waiting room: put the Compute app behind a VCL
CDN service whose VCL consults a dictionary (e.g. `waiting_room` → `enabled`) to
decide whether to route traffic through the queue. This script toggles that flag.

## Why a script?

Fastly Alerts can *notify* (email, Slack, webhook) but cannot execute API changes
themselves. Edge dictionary items, however, can be updated **live** on the active
version (no clone/activate) and propagate in seconds. This script polls traffic and
performs that update, with **hysteresis** so the queue doesn't flap on/off.

```
requests/s >= HIGH_RPS                     -> enabled = 1  (queue ON)
requests/s <  LOW_RPS for COOLDOWN ticks   -> enabled = 0  (queue OFF)
between LOW and HIGH                        -> hold current state
```

## Authentication

The API token is **never hardcoded**. It is read from, in order:

1. `FASTLY_API_TOKEN` environment variable
2. `fastly auth token --quiet` (the Fastly CLI's active token)

The token needs write access to the target service's dictionaries.

## Configuration

All settings are environment variables (with sensible defaults):

| Variable        | Default                  | Description                                        |
|-----------------|--------------------------|----------------------------------------------------|
| `SERVICE_ID`    | *(VCL service id)*       | VCL service that owns the dictionary               |
| `DICT_ID`       | *(dictionary id)*        | Edge dictionary ID                                 |
| `DICT_KEY`      | `enabled`                | Dictionary key holding the 0/1 flag                |
| `HIGH_RPS`      | `500`                    | Turn the queue **on** at/above this requests/s     |
| `LOW_RPS`       | `200`                    | Candidate to turn **off** below this requests/s    |
| `COOLDOWN`      | `5`                      | Consecutive low ticks required before turning off  |
| `POLL_INTERVAL` | `10`                     | Seconds between evaluations                        |
| `SOURCE`        | `realtime`               | `realtime` (low latency) or `historical` (~1-2 min delay) |

Copy `queue-autoscale.env.example` to `queue-autoscale.env` and edit for your service.
**Do not commit** a file containing a real token.

## Usage

```bash
# One evaluation (safe to test; only writes if a threshold is crossed)
./queue-autoscale.sh --once

# Run continuously with custom thresholds
HIGH_RPS=800 LOW_RPS=300 POLL_INTERVAL=10 ./queue-autoscale.sh

# Use delayed historical stats instead of real-time
SOURCE=historical ./queue-autoscale.sh
```

## Running as a service (systemd)

A unit template is provided in `queue-autoscale.service`.

```bash
sudo cp queue-autoscale.service /etc/systemd/system/
sudo mkdir -p /etc/queue-autoscale
sudo cp queue-autoscale.env.example /etc/queue-autoscale/queue-autoscale.env
sudo $EDITOR /etc/queue-autoscale/queue-autoscale.env   # set FASTLY_API_TOKEN + thresholds
sudo systemctl daemon-reload
sudo systemctl enable --now queue-autoscale
journalctl -u queue-autoscale -f
```

## Finding your dictionary IDs

```bash
fastly service dictionary list --service-id <VCL_SERVICE_ID> --version active
fastly service dictionary-entry list --service-id <VCL_SERVICE_ID> --dictionary-id <DICT_ID>
```
