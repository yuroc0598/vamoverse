import shutil
import subprocess
from pathlib import Path

import pytest

BACKEND = Path(__file__).parents[2]
SUITABLE = """#!/bin/bash
echo "$(basename "$0") $*" >> "{log}"
if [ "$1 $2" = "-m venv" ]; then mkdir -p .venv/bin; cp "$0" .venv/bin/python; fi
"""
TOO_OLD = """#!/bin/bash
exit 1
"""
INSTALL = "python -m pip install --quiet --disable-pip-version-check -e ."
SERVE = "-m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir app"


class Computer:
    def __init__(self, home: Path, pythons: dict[str, str]) -> None:
        self.log, self.backend, self.programs = home / "log", home / "backend", home / "bin"
        self.backend.mkdir()
        self.programs.mkdir()
        for name in ("run.sh", "pyproject.toml"):
            shutil.copy(BACKEND / name, self.backend / name)
        for name in ("bash", "basename", "dirname", "cmp", "cp", "mkdir", "rm"):
            found = shutil.which(name)
            assert found
            (self.programs / name).symlink_to(found)
        for name, script in pythons.items():
            (self.programs / name).write_text(script.format(log=self.log))
            (self.programs / name).chmod(0o755)

    def run(self, *words: str) -> tuple[int, str, list[str]]:
        self.log.write_text("")
        done = subprocess.run([self.backend / "run.sh", *words], env={"PATH": str(self.programs)}, capture_output=True, text=True, timeout=30, check=False)
        return done.returncode, done.stdout + done.stderr, [line for line in self.log.read_text().splitlines() if " -c " not in line]


@pytest.mark.parametrize("name", ["python3.12", "python3.13", "python3.14", "python3"])
def test_the_server_starts_with_any_suitable_python(tmp_path: Path, name: str) -> None:
    computer = Computer(tmp_path, {"python3": TOO_OLD, name: SUITABLE})
    assert computer.run("api")[2] == [f"{name} -m venv --clear .venv", INSTALL, "python -m app.migrate", f"python {SERVE}"]


def test_a_computer_without_a_suitable_python_is_told_what_to_install(tmp_path: Path) -> None:
    code, said, started = Computer(tmp_path, {"python3": TOO_OLD}).run("api")
    assert (code, started) == (1, [])
    assert "brew install python@3.12" in said


def test_packages_are_installed_again_when_their_python_is_gone(tmp_path: Path) -> None:
    computer = Computer(tmp_path, {"python3.12": SUITABLE})
    computer.run("install")
    (computer.backend / ".venv/bin/python").unlink()
    (computer.backend / ".venv/bin/python").symlink_to(tmp_path / "removed")
    (computer.programs / "python3.12").write_text(SUITABLE.format(log=computer.log).replace("mkdir -p", "rm -rf .venv; mkdir -p"))
    assert INSTALL in computer.run("install")[2]


def test_packages_are_installed_once_and_again_when_they_change(tmp_path: Path) -> None:
    computer = Computer(tmp_path, {"python3.12": SUITABLE})
    assert INSTALL in computer.run("install")[2]
    assert computer.run("install")[2] == []
    with (computer.backend / "pyproject.toml").open("a") as file:
        file.write("\n")
    assert INSTALL in computer.run("install")[2]


def test_the_settings_file_is_read_and_never_replaces_what_was_given(tmp_path: Path) -> None:
    computer = Computer(tmp_path, {"python3.12": SUITABLE})
    (tmp_path / ".env.local").write_text("DATABASE_URL=x\n")
    with_settings = "python -m dotenv -f ../.env.local run --no-override -- .venv/bin/python"
    assert computer.run("migrate")[2][-1] == f"{with_settings} -m app.migrate"
    assert computer.run("worker", "hourly")[2] == [f"{with_settings} -m app.worker hourly"]
