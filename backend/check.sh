#!/bin/bash
set -u
cd "$(dirname "$0")" || exit 1
if [ -z "${PYTHON:-}" ]; then
  PYTHON=.venv/bin/python
  ./run.sh install && "$PYTHON" -m pip install --quiet --disable-pip-version-check -e '.[dev]' || exit 1
fi
PATHS=("$@")
[ $# -eq 0 ] && PATHS=(app scripts tests)
TYPED=()
for path in "${PATHS[@]}"; do [ "$path" = tests ] || TYPED+=("$path"); done
failed=0
ruff=0; format=0; types=0; structure=0; collect=0
"$PYTHON" -m ruff check "${PATHS[@]}" || { ruff=$?; failed=1; }
"$PYTHON" -m ruff format --check --quiet "${PATHS[@]}" || { format=$?; echo "Run ruff format"; failed=1; }
"$PYTHON" -m pyright --pythonpath "$(command -v "$PYTHON")" "${TYPED[@]}" || { types=$?; failed=1; }
"$PYTHON" -m pytest -q tests/test_structure.py || { structure=$?; failed=1; }
"$PYTHON" -m pytest --collect-only -q tests || { collect=$?; failed=1; }
commit=$(git rev-parse HEAD 2>/dev/null || echo unknown)
dirty=false
[ -n "$(git status --porcelain 2>/dev/null)" ] && dirty=true
printf 'CHECK {"commit":"%s","dirty":%s,"paths":"%s","ruff":%d,"format":%d,"types":%d,"structure":%d,"collect":%d,"exit":%d}\n' "$commit" "$dirty" "${PATHS[*]}" "$ruff" "$format" "$types" "$structure" "$collect" "$failed"
exit $failed
