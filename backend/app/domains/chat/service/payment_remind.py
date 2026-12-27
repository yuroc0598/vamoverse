from __future__ import annotations

import re
from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.chat.repo import payment_remind as repo
from app.domains.chat.service.send_texts import SEND_COPY
from app.domains.chat.service.threads import name_of
from app.domains.chat.service.updates import UPDATE_VALUE_MAX, post_update
from app.domains.students.service.blocks import either_blocked, is_blocked
from app.shared.format import format_money
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.chat.types import RegistrationReminderLine

CONTROL = re.compile("[" + "".join(chr(c) for c in (*range(0x20), 0x7F, 0x2028, 0x2029)) + "]")


def usable_text(value: str | None) -> str:
    collapsed = re.sub(r"\s+", " ", CONTROL.sub(" ", value or ""))
    return text.trim(text.cut(text.trim(collapsed), 0, UPDATE_VALUE_MAX))


async def reminder_blocked_text(db: Db, provider_id: str, by_user_id: str, payer_user_id: str) -> str | None:
    if not await either_blocked(db, by_user_id, payer_user_id) and not await is_blocked(db, provider_id, payer_user_id):
        return None
    return text.fill(SEND_COPY["reminderBlocked"], name=first_name(await name_of(db, payer_user_id)))


async def post_registration_reminder_line(t: Db, line: RegistrationReminderLine) -> None:
    names = await maybe_one(t, repo.REMINDER_NAMES, [line["providerId"], line["payerUserId"]])
    params = {
        "family": usable_text(first_name((names["payer"] if names else None) or "")),
        "item": usable_text(line["title"]),
        "coach": usable_text(first_name((names["coach"] if names else None) or "")),
        "amount": usable_text(format_money(line["amountCents"])),
    }
    if any(not value for value in params.values()):
        return
    await t.query("SAVEPOINT registration_reminder_line")
    try:
        await post_update(
            t,
            {
                "kind": "payment_remind",
                "eventKey": f"payment_remind:{line['registrationId']}:{line['reminderId']}",
                "actor": "coach",
                "target": {"direct": {"providerId": line["providerId"], "familyUserId": line["payerUserId"]}},
                "params": params,
                "subject": {"type": "registration", "id": line["registrationId"]},
            },
        )
        await t.query("RELEASE SAVEPOINT registration_reminder_line")
    except Exception:
        await t.query("ROLLBACK TO SAVEPOINT registration_reminder_line")
        await t.query("RELEASE SAVEPOINT registration_reminder_line")
