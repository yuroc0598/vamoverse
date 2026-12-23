#!/bin/bash
set -u
cd "$(dirname "$0")" || exit 1
PYTHON=${PYTHON:-.venv/bin/python}
command -v "$PYTHON" >/dev/null || PYTHON=python3
PATHS=("$@")
[ $# -eq 0 ] && PATHS=(app tests)
TYPED=()
for path in "${PATHS[@]}"; do [ "$path" = tests ] || TYPED+=("$path"); done
failed=0
"$PYTHON" -m ruff check "${PATHS[@]}" || failed=1
"$PYTHON" -m ruff format --check --quiet "${PATHS[@]}" || { echo "Run ruff format"; failed=1; }
"$PYTHON" -m pyright --pythonpath "$(command -v "$PYTHON")" "${TYPED[@]}" || failed=1
"$PYTHON" -m pytest -q tests/test_structure.py || failed=1
exit $failed
