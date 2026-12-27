import re
from pathlib import Path

STEPS = Path(__file__).resolve().parents[2] / "db" / "migrations"
CHECK = re.compile(r"ADD CONSTRAINT\s+(\w+)\s+CHECK\s*\((.*?)\)\s*(?:NOT VALID)?\s*;", re.S | re.I)
DROPPED_ON_PURPOSE = {"0041_students_chat.sql"}


def test_a_later_step_never_drops_an_allowed_value() -> None:
    allowed: dict[str, set[str]] = {}
    lost: list[str] = []
    for step in sorted(STEPS.glob("*.sql")):
        for name, rule in CHECK.findall(step.read_text()):
            values = set(re.findall(r"'([^']+)'", rule))
            if not values:
                continue
            gone = allowed.get(name, set()) - values
            if gone and step.name not in DROPPED_ON_PURPOSE:
                lost.append(f"{step.name} {name}: {sorted(gone)}")
            allowed[name] = values
    assert lost == []
