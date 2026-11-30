#!/usr/bin/env bash
# Production start (Render) for the client booking app.
# The shared database is set up by the dispatch app, so there is nothing to migrate here.
set -euo pipefail
cd "$(dirname "$0")"
exec daphne -b 0.0.0.0 -p "${PORT:-8001}" config.asgi:application
