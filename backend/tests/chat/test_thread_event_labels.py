from typing import get_args

from app.domains.chat.service.thread_events import SHORT_LABELS
from app.domains.chat.types import UpdateKind


def test_every_update_kind_has_plain_words() -> None:
    kinds = get_args(UpdateKind)
    assert kinds, "UpdateKind is empty"
    missing = [k for k in kinds if k not in SHORT_LABELS]
    assert not missing, f"kinds without recap words: {missing}"
    raw = {k: v for k, v in SHORT_LABELS.items() if "_" in v}
    assert not raw, f"recap labels with raw keys: {raw}"
    assert set(SHORT_LABELS) == set(kinds)
