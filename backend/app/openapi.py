import json
import sys
from pathlib import Path
from typing import Any

from app.main import app


def document() -> dict[str, Any]:
    return app.openapi()


if __name__ == "__main__":
    text = json.dumps(document(), indent=1, ensure_ascii=False, sort_keys=True) + "\n"
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(text)
    else:
        sys.stdout.write(text)
