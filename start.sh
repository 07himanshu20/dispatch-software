#!/usr/bin/env bash
# Start the backend (Django + websockets on :8000) and the frontend (Vite on :5173).
# Requires PostgreSQL and Redis to be running locally. Press Ctrl+C to stop both.
set -euo pipefail
cd "$(dirname "$0")"

( cd backend
  .venv/bin/python manage.py migrate --noinput
  .venv/bin/python manage.py seed_demo
  exec .venv/bin/daphne -b 127.0.0.1 -p 8000 config.asgi:application ) &
BACKEND=$!
trap 'kill $BACKEND 2>/dev/null || true' EXIT

cd frontend
npm run dev -- --host 127.0.0.1 --port 5173
