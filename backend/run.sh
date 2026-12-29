#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

find_python() {
  local name
  for name in python3.12 python3.13 python3.14 python3; do
    if "$name" -c 'import sys, venv, ensurepip; raise SystemExit(sys.version_info < (3, 12))' > /dev/null 2>&1; then
      command -v "$name"
      return
    fi
  done
  echo "The server needs Python 3.12 or newer. On a Mac: brew install python@3.12" >&2
  return 1
}

install() {
  cmp -s pyproject.toml .venv/installed.toml && .venv/bin/python -c '' 2> /dev/null && return
  if [ -L .venv ]; then
    echo "backend/.venv is a link to another folder, and installing would empty that folder. Remove the link (rm backend/.venv), then run this again." >&2
    return 1
  fi
  local python
  python=$(find_python)
  echo "Installing the Python packages. This happens the first time and when they change."
  "$python" -m venv --clear .venv
  .venv/bin/python -m pip install --quiet --disable-pip-version-check -e .
  cp pyproject.toml .venv/installed.toml
}

if [ -z "${PYTHON:-}" ]; then
  install
  PYTHON=.venv/bin/python
fi
export NODE_ENV="${NODE_ENV:-development}"
RUN=("$PYTHON")
[ -f ../.env.local ] && RUN=("$PYTHON" -m dotenv -f ../.env.local run --no-override -- "$PYTHON")
case "${1:-api}" in
  install) ;;
  api)
    "${RUN[@]}" -m app.migrate
    exec "${RUN[@]}" -m uvicorn app.main:app --host 127.0.0.1 --port "${API_PORT:-8000}" --reload --reload-dir app
    ;;
  worker) shift; exec "${RUN[@]}" -m app.worker "$@" ;;
  migrate) exec "${RUN[@]}" -m app.migrate ;;
  seed) shift; exec "${RUN[@]}" -m scripts.seed "$@" ;;
  timeline) shift; exec "${RUN[@]}" -m app.timeline "$@" ;;
  *) echo "usage: backend/run.sh install | api | worker [frequent] [hourly] | migrate | timeline | seed [fixture]" >&2; exit 2 ;;
esac
