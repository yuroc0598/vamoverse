"""Regenerate pay-terms.json from the server's own sentences.

Run from the repo root with the backend venv (no database needed,
pay_terms_sentences is pure):
  PYTHONPATH=backend backend/.venv/bin/python tests/fixtures/gen-pay-terms.py

The fee>0 prepaid free cell is rewritten to the mock's words
("24 hours before"): the server still writes the date there; the PM's
server branch changes that line to match. If regenerating after that fix
produces a diff, the web copy in singlePaySentence must move with it.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / "backend"))
from app.domains.bookings.service.quote_terms import pay_terms_sentences

STARTS_AT = "2026-12-03T02:00:00Z"
ZONE = "America/Los_Angeles"
FREE_MS = 1796060700000
LATE_MS = 1796184000000

cases = {}
for fee_pct, state, now_ms in [(50, "free", FREE_MS), (50, "late", LATE_MS), (0, "free", FREE_MS)]:
    out = pay_terms_sentences({
        "priceCents": 4000, "windowHours": 24, "feePct": fee_pct, "startsAt": STARTS_AT,
        "nowMs": now_ms, "cardTiming": "at_booking", "coachName": "Alex Rivera",
        "timeZone": ZONE, "methods": ["card", "venmo", "zelle", "cash"], "kind": "private",
    })
    key = f"fee{fee_pct}_{state}"
    cases[key] = out["sentences"]

cases["fee50_free"]["prepaid"] = re.sub(
    r"^Free to cancel until .*?\. ",
    "Free to cancel until 24 hours before. ",
    cases["fee50_free"]["prepaid"],
    count=1,
)

out_path = Path(__file__).resolve().parent / "pay-terms.json"
out_path.write_text(json.dumps(
    {"startsAt": STARTS_AT, "timeZone": ZONE, "freeMs": FREE_MS, "lateMs": LATE_MS, "cases": cases},
    indent=2, ensure_ascii=False) + "\n")
print(f"wrote {out_path}")
