import json
import sys
from pathlib import Path

sys.path.insert(0, "backend")

from app.openapi import document
from tests.coverage import uncovered

calls = [json.loads(line) for line in Path(sys.argv[1]).read_text().splitlines()]
missing = uncovered(calls, document()["paths"])
print(f"{len(calls)} requests, {len(missing)} operations without a 2xx answer")
print("\n".join(missing))
sys.exit(1 if missing else 0)
