from app.core import settings, text
from app.core.db import Db
from app.core.errors import fail
from app.core.text import fill
from app.domains.coaches.repo import profile
from app.domains.coaches.repo import setup as repo
from app.domains.coaches.types import CoachSetup, SetupFlow, SetupStep
from app.shared.format import name_list
from app.shared.wording import COACH_SETUP_COPY, PAY_METHOD_LABELS, PAY_METHODS


async def setup_flow(db: Db, provider_id: str) -> SetupFlow:
    row = await repo.flow_row(db, provider_id)
    if row is None:
        raise fail.not_found("Coach")
    copy = COACH_SETUP_COPY
    role = "coach" if row["coaching"] else "hitter"
    steps: list[SetupStep] = [
        {
            "key": "offer",
            "title": copy["offerTitle"],
            "text": copy["offerText"] if row["coaching"] else copy["offerHittingText"],
            "done": row["offer"],
            "required": True,
            "path": f"/settings/business?welcome=1&for={role}&step=offer",
        },
        {
            "key": "hours",
            "title": copy["hoursTitle"],
            "text": copy["hoursText"],
            "done": row["hours"],
            "required": True,
            "path": f"/settings/business?welcome=1&for={role}&step=hours",
        },
        {
            "key": "pay",
            "title": copy["payTitle"],
            "text": copy["payText"],
            "done": row["pay"],
            "required": True,
            "path": f"/settings/business?welcome=1&for={role}&step=pay",
        },
        {
            "key": "cancel",
            "title": copy["cancelTitle"],
            "text": fill(copy["cancelText"], hours=row["cancelHours"]),
            "done": True,
            "required": False,
            "path": f"/settings/business?welcome=1&for={role}&step=cancel",
        },
        {
            "key": "page",
            "title": copy["pageTitle"],
            "text": copy["pageText"],
            "done": row["page"],
            "required": False,
            "path": f"/settings/business?welcome=1&for={role}&step=page",
        },
    ]
    url = f"{settings.app_url()}/p/{row['slug']}"
    flow: SetupFlow = {
        "title": copy["flowTitle"],
        "steps": steps,
        "openTimes": row["offer"] and row["hours"] and row["pay"],
        "canTakeBookings": row["pay"],
        "missing": [step["key"] for step in steps if step["required"] and not step["done"]],
        "share": {"url": url, "text": fill(copy["shareMessage"], url=url), "label": copy["shareLabel"]},
    }
    return flow


async def require_can_take_bookings(db: Db, provider_id: str, price_cents: int = 1) -> None:
    if price_cents <= 0 or await repo.can_take_bookings(db, provider_id):
        return
    name = await profile.display_name(db, provider_id) or ""
    first = text.split_words(name) or [name]
    raise fail.conflict(fill(COACH_SETUP_COPY["notReady"], coach=first[0]), {"reason": "coach_not_ready"})


async def coach_setup(db: Db, provider_id: str) -> CoachSetup | None:
    row = await repo.coach_row(db, provider_id)
    if row is None:
        raise fail.not_found("Coach")
    if row["dismissed"] or row["booked"]:
        return None
    takes = [m for m in PAY_METHODS if row[m]]
    url = f"{settings.app_url()}/p/{row['slug']}"
    copy = COACH_SETUP_COPY
    return {
        "title": copy["title"],
        "items": [
            {
                "key": "getPaid",
                "title": copy["getPaidTitle"],
                "done": len(takes) > 0,
                "text": fill(copy["getPaidDone"], methods=name_list([PAY_METHOD_LABELS[m] for m in takes])) if takes else copy["getPaidText"],
                "actionLabel": copy["getPaidAction"],
                "href": "/money#how",
                "options": [
                    {"label": PAY_METHOD_LABELS["card"], "href": "/money#card"},
                    {"label": PAY_METHOD_LABELS["venmo"], "href": "/money#venmo"},
                    {"label": PAY_METHOD_LABELS["zelle"], "href": "/money#zelle"},
                    {"label": PAY_METHOD_LABELS["cash"], "href": "/money#cash"},
                ],
            },
            {
                "key": "firstLesson",
                "title": copy["firstLessonTitle"],
                "done": row["offerings"],
                "text": copy["firstLessonDone"] if row["offerings"] else copy["firstLessonText"],
                "actionLabel": copy["firstLessonAction"],
                "href": "/offerings/new",
            },
            {
                "key": "share",
                "title": copy["shareTitle"],
                "text": copy["shareText"],
                "done": False,
                "actionLabel": copy["shareAction"],
                "href": url,
            },
        ],
        "share": {"url": url, "text": fill(copy["shareMessage"], url=url), "label": copy["shareLabel"]},
    }


async def dismiss_coach_setup(db: Db, provider_id: str) -> None:
    await repo.dismiss(db, provider_id)
