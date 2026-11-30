#!/usr/bin/env bash
# Start both apps for local development. Requires PostgreSQL and Redis to be running.
#
#   Client booking app      backend :8001   website http://127.0.0.1:5173
#   Dispatch software app   backend :8000   website http://127.0.0.1:5174/dispatch
#
# Press Ctrl+C to stop everything.
set -euo pipefail
cd "$(dirname "$0")"
PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null || true' EXIT

# The dispatch app sets up the shared database (tables + demo data), so it goes first.
( cd dispatch-software/backend
  .venv/bin/python manage.py migrate --noinput
  .venv/bin/python manage.py seed_demo
  exec .venv/bin/daphne -b 127.0.0.1 -p 8000 config.asgi:application ) &
PIDS+=($!)
( cd client-booking/backend && exec .venv/bin/daphne -b 127.0.0.1 -p 8001 config.asgi:application ) &
PIDS+=($!)
( cd dispatch-software/frontend && exec npm run dev -- --host 127.0.0.1 ) &
PIDS+=($!)
( cd client-booking/frontend && exec npm run dev -- --host 127.0.0.1 ) &
PIDS+=($!)
wait
