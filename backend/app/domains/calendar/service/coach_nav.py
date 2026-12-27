from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.calendar.repo import coach_nav as repo
from app.domains.calendar.service.coach_offerings import not_paid_players
from app.domains.calendar.types import AddKey, CoachNav, MenuKey, TabKey
from app.shared import time as time_
from app.shared.wording import COACH_ADD_LABELS, COACH_MENU_LABELS, COACH_TAB_LABELS, MONEY_NOTICE

MENU: tuple[MenuKey, ...] = ("settings", "gettingPaid", "calendarSync")


async def coach_nav(db: Db, provider_id: str, user_id: str) -> CoachNav:
    row = await maybe_one(db, repo.COACH_NAV, [provider_id, user_id])
    if row is None:
        raise fail.not_found("Coach")
    unpaid = await not_paid_players(db, provider_id)
    shown: dict[TabKey, bool] = {
        "calendar": True,
        "lessons": row["coaching"],
        "hitting": row["hitting"],
        "events": row["coaching"] or row["hosts"],
        "money": True,
    }
    offered: dict[AddKey, bool] = {
        "lesson": row["coaching"],
        "group": row["coaching"],
        "hitting": row["coaching"] or row["hitting"],
        "camp": row["coaching"],
        "tournament": row["coaching"],
    }
    return {
        "tabs": [{"key": key, "label": COACH_TAB_LABELS[key], "badge": unpaid if key == "money" and unpaid > 0 else None} for key, on in shown.items() if on],
        "add": [{"key": key, "label": COACH_ADD_LABELS[key]} for key, on in offered.items() if on],
        "menu": [{"key": key, "label": COACH_MENU_LABELS[key]} for key in MENU],
        "unreadNotifications": row["unread"],
        "today": time_.today_in(row["timezone"], clock.business_now()),
        "moneyNotice": None if row["charges"] else MONEY_NOTICE,
    }
