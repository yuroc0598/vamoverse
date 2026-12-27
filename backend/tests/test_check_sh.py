import json
import os
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
CHECK = BACKEND / "check.sh"


def _report(line: str) -> dict:
    assert line.startswith("CHECK ")
    return json.loads(line[len("CHECK ") :])


def _env() -> dict:
    env = dict(os.environ)
    env["PYTHON"] = sys.executable
    return env


def test_failing_part_reports_exit_1_and_the_right_line(tmp_path: Path) -> None:
    bad = tmp_path / "bad.py"
    bad.write_text("import os\n")
    target = str(tmp_path)
    direct = subprocess.run([str(CHECK), target], capture_output=True, text=True, cwd=BACKEND, env=_env())
    assert direct.returncode == 1
    last = direct.stdout.splitlines()[-1]
    report = _report(last)
    assert report["ruff"] == 1
    parts = [report[name] for name in ("ruff", "format", "types", "structure")]
    assert all(isinstance(code, int) for code in parts)
    assert report["exit"] == (1 if any(parts) else 0)
    assert report["exit"] == 1
    assert target in report["paths"]
    assert report["commit"]
    assert isinstance(report["dirty"], bool)
    piped = subprocess.run(
        ["bash", "-c", f'set -o pipefail; "{CHECK}" "{target}" 2>/dev/null | tail -n 1'],
        capture_output=True,
        text=True,
        cwd=BACKEND,
        env=_env(),
    )
    assert piped.returncode == 1
    through = _report(piped.stdout.strip())
    assert through["ruff"] == 1
    assert through["exit"] == 1
    assert target in through["paths"]
