import re
from pathlib import Path

from app.shared import wording

REPO = Path(__file__).resolve().parents[3]

RECORDED = (REPO / "scripts" / "record-fixtures.ts").read_text()


def _fixture_numbers() -> list[str]:
    return sorted({m.group(1) for m in re.finditer(r"\+1(\d{10})", RECORDED)})


def test_no_seeded_fixture_number_appears_in_the_texts_of_server_or_app() -> None:
    numbers = _fixture_numbers()
    assert len(numbers) > 0

    server_copy = [Path(wording.__file__).read_text(), (REPO / "ios-native" / "VamoKit" / "Sources" / "VamoKit" / "Resources" / "strings.json").read_text()]
    for number in numbers:
        for index, text in enumerate(server_copy):
            digits = re.sub(r"\D", "", text)
            assert number not in digits, f"fixture number {number} in copy[{index}]"
