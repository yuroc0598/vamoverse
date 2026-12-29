import json
import os
import subprocess
import sys


def test_seed_process(database) -> None:
    proc = subprocess.Popen(
        [sys.executable, "-m", "tests.seed_page"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
        env={**os.environ, "PYTHONPATH": os.path.abspath(".")},
    )
    assert proc.stdin and proc.stdout
    calls = [
        {"id": 1, "op": "ensureActor", "args": {"id": "usr_seed1", "email": "seed1@example.com", "name": "Seed One"}},
        {
            "id": 2,
            "op": "onboard",
            "args": {"userId": "usr_seed1", "data": {"displayName": "Seed One", "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}}},
        },
        {"id": 3, "op": "sql", "args": {"query": "SELECT id FROM users WHERE id = $1", "params": ["usr_seed1"]}},
    ]
    for call in calls:
        proc.stdin.write(json.dumps(call) + "\n")
    proc.stdin.flush()
    for _ in calls:
        print(proc.stdout.readline()[:200])
    proc.stdin.close()
    assert proc.wait(timeout=60) == 0, proc.stderr.read()[-2000:]
