from __future__ import annotations

from typing import Any

from pydantic.alias_generators import to_snake

import app.shared.format_groups
from tests.shared._codec import keywords, run_table


def _admit(given: dict[str, Any]) -> str:
    return app.shared.format_groups.admit_confirm_text(app.shared.format_groups.AdmitConfirm(**{to_snake(key): value for key, value in given.items()}))


def _ask(given: dict[str, Any]) -> str:
    return app.shared.format_groups.admit_ask_text(app.shared.format_groups.AdmitAsk(**{to_snake(key): value for key, value in given.items()}))


CALLS = {
    "admitConfirmText": _admit,
    "admitAskText": _ask,
    "queueText": app.shared.format_groups.queue_text,
    "moveFullText": app.shared.format_groups.move_full_text,
    "movedPayText": app.shared.format_groups.moved_pay_text,
    "nameList": app.shared.format_groups.name_list,
    "refundResultText": app.shared.format_groups.refund_result_text,
    "cancelDoneText": app.shared.format_groups.cancel_done_text,
    "moneyFateText": keywords(app.shared.format_groups.money_fate_text),
}


def test_format_groups_vectors():
    run_table(CALLS, "format_groups")
