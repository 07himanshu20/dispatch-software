#!/usr/bin/env bash
# Production start (Render): update the database, load demo data once, then serve.
set -euo pipefail
cd "$(dirname "$0")"
python manage.py migrate --noinput
python manage.py seed_demo || echo "Demo data step failed; starting anyway."
exec daphne -b 0.0.0.0 -p "${PORT:-8000}" config.asgi:application
