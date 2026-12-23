#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
PYTHON=${PYTHON:-.venv/bin/python}
if [ ! -x "$PYTHON" ]; then
  python3 -m venv .venv
  .venv/bin/python -m pip install --quiet -e '.[dev]'
fi
if [ -f ../.env.local ]; then
  set -a
  . ../.env.local
  set +a
fi
export NODE_ENV="${NODE_ENV:-development}"
case "${1:-api}" in
  api) exec "$PYTHON" -m uvicorn app.main:app --host 127.0.0.1 --port "${API_PORT:-8000}" --reload --reload-dir app ;;
  worker) exec "$PYTHON" -m app.worker "${@:2}" ;;
  migrate) exec "$PYTHON" -m app.migrate ;;
  *) echo "usage: backend/run.sh api | worker [frequent] [hourly] | migrate" >&2; exit 2 ;;
esac
