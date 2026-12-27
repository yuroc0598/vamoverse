from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Literal, TypedDict, cast

from app.core import clock, text
from app.core.db import Db, Row, maybe_one
from app.core.errors import fail
from app.domains.events.repo import signups as signups_repo
from app.domains.events.service import events as events_svc
from app.domains.events.service import views as views_svc
from app.domains.events.service.eligibility import INELIGIBLE_MESSAGES, eligibility_for
from app.domains.events.service.views import closed_message
from app.domains.events.types import SignupPlayer
from app.domains.payments.service import payhow
from app.shared import time as time_lib
from app.shared.events_format import camp_days_label, refresh_option_label
from app.shared.format import name_list
from app.shared.wording import ATTEND_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, FamilyPlayer
    from app.domains.events.types import (
        EventDayView,
        EventOptionView,
        EventPublic,
        EventRow,
        EventSpan,
        FamilyOption,
        OwnRegistration,
        SignupPlayer,
        SignupState,
        ViewerStatus,
    )


type ListFamily = Callable[[Db, Actor], Awaitable[list[FamilyPlayer]]]


class AttendRow(TypedDict):
    attend: Literal["signed_up", "pick", "hidden"]
    state: Literal["held", "signed_up", "pick", "not_eligible"]
    attendText: str | None
    path: str | None


def _shown_option(option: EventOptionView, days: list[EventDayView]) -> EventOptionView:
    live = [d["id"] for d in days if d["id"] in option["dayIds"] and d["status"] == "scheduled"]
    label = option["label"] if option["division"] else refresh_option_label(option["label"], len(live)) or option["daysText"]
    return {**option, "label": label, "dayIds": live}


def _own_days_text(own: list[str] | None, group: list[str], days: list[EventDayView], time_zone: str) -> str | None:
    mine = [d for d in days if d["id"] in group and (own is None or d["id"] in own) and d["status"] == "scheduled"]
    if not mine:
        return None
    named = camp_days_label([d["startsAt"] for d in mine], [d["startsAt"] for d in days if d["status"] == "scheduled"], time_zone)
    if named is not None or len(mine) == len(group):
        return named
    return name_list([time_lib.format_date_time(d["startsAt"], time_zone, {"weekday": None, "hour": None, "minute": None}) for d in mine])


def _with_days(rows: list[Row], options: list[EventOptionView], days: list[EventDayView], time_zone: str) -> list[OwnRegistration]:
    groups = {o["id"]: o["dayIds"] for o in options if not o["division"]}
    for row in rows:
        row.pop("letInLate")
        row["daysText"] = _own_days_text(row.pop("ownDayIds"), groups.get(row["optionId"], []), days, time_zone)
    return cast("list[OwnRegistration]", rows)


async def event_public(db: Db, event_id: str, actor: Actor | None, list_family: ListFamily) -> EventPublic:
    e = await events_svc.get_event_row(db, event_id)
    access = await views_svc.host_access(db, event_id, actor["userId"]) if actor else None
    if e is None or (e["status"] == "draft" and (access is None or access["status"] != "accepted")):
        raise fail.not_found("Event")
    days = await views_svc.list_days(db, event_id)
    every = await views_svc.list_options(db, e, days)
    options = [_shown_option(o, days) for o in every if o["dayCount"] > 0]
    span = await events_svc.event_span(db, event_id)
    state = views_svc.signup_state(e, span["firstStartsAt"] if span else None)
    waiver = await views_svc.current_waiver(db, event_id)
    is_host = access is not None and access["status"] == "accepted"
    family, my_rows = await _family_rows(db, e, span, state, options, days, actor, list_family)
    my_registrations = _with_days(my_rows, every, days, e["timezone"])
    viewer: ViewerStatus = _viewer_status(e, state, family, actor, is_host)
    return {
        "event": await views_svc.to_event_view(db, e, span, days),
        "hosts": await views_svc.public_hosts(db, event_id),
        "days": days,
        "options": [
            {**o, "payOptions": payhow.pay_options_for(price_cents=o["currentPriceCents"], methods=e["methods"], takes_cards=e["takesCards"])} for o in options
        ],
        "waiver": {"id": waiver["id"], "version": waiver["version"], "body": waiver["body"]} if waiver else None,
        "open": state["open"] and any(not o["full"] for o in options),
        "closedReason": closed_message(e, state["reason"]) if state["reason"] else ("Full: join the waitlist." if all(o["full"] for o in options) else None),
        "waitlistOpen": state["open"],
        "viewer": viewer,
        "family": family,
        "myRegistrations": my_registrations,
    }


def _attendance(player_id: str, registrations: list[OwnRegistration], choices: list[FamilyOption], time_zone: str) -> AttendRow:
    held = next((r for r in registrations if r["playerId"] == player_id and r["status"] == "held"), None)
    live = next((r for r in registrations if r["playerId"] == player_id and r["status"] in ("confirmed", "offered")), None)
    if held:
        return {
            "attend": "signed_up",
            "state": "held",
            "attendText": text.fill(
                ATTEND_COPY["held"],
                time=time_lib.format_time(held["holdExpiresAt"], time_zone).replace(" ", " "),
            )
            if held["holdExpiresAt"]
            else ATTEND_COPY["signedUp"],
            "path": f"/r/{held['id']}",
        }
    if live:
        return {"attend": "signed_up", "state": "signed_up", "attendText": ATTEND_COPY["signedUp"], "path": f"/r/{live['id']}"}
    if any(c["eligible"] for c in choices):
        return {"attend": "pick", "state": "pick", "attendText": None, "path": None}
    blocked = next((c for c in choices if not c["eligible"] and c["message"]), None)
    return {"attend": "hidden", "state": "not_eligible", "attendText": blocked["message"] if blocked else None, "path": None}


async def _family_rows(
    db: Db,
    e: EventRow,
    span: EventSpan | None,
    state: SignupState,
    options: list[EventOptionView],
    days: list[EventDayView],
    actor: Actor | None,
    list_family: ListFamily,
) -> tuple[list[SignupPlayer], list[Row]]:
    family: list[SignupPlayer] = []
    if not actor:
        return family, []
    players = await list_family(db, actor)
    my_registrations = await db.query(signups_repo.EVENT_REGISTRATIONS_SELECT_SQL, [e["id"], actor["userId"]])
    taken = {
        f"{r['optionId']}:{r['playerId'] if r['playerId'] is not None else 'null'}"
        for r in my_registrations
        if r["status"] in ("held", "confirmed", "waitlisted", "offered")
    }
    age_date = f"{span['startDate'][:4]}-12-31" if e["kind"] == "match" and span else (span["startDate"] if span else None)
    what = "division" if e["kind"] == "match" else "camp"
    now_ms = clock.ms(clock.business_now())
    holding = {
        (r["optionId"], r["playerId"]): r
        for r in my_registrations
        if r["status"] == "invited" and r["offerExpiresAt"] is not None and clock.ms(r["offerExpiresAt"]) > now_ms
    }
    invites = {
        key: r["offerExpiresAt"]
        for key, r in holding.items()
        if (state["reason"] in (None, "deadline_passed") and (e["kind"] == "camp" or r["waitlistedAt"] is not None))
        or (state["reason"] == "started" and r["letInLate"])
    }
    for p in players:
        choices: list[FamilyOption] = [
            {
                "optionId": o["id"],
                "inviteOpen": (o["id"], p["id"]) in invites,
                "inviteUntil": invites.get((o["id"], p["id"])),
                **eligibility_for(
                    views_svc.limits_for(e, o),
                    p,
                    options={
                        "age_on_date": age_date,
                        "seats_left": o["seatsLeft"] + (1 if (o["id"], p["id"]) in holding else 0),
                        "is_open": state["open"] or (o["id"], p["id"]) in invites,
                        "already_registered": f"{o['id']}:{p['id']}" in taken,
                        "what": what,
                    },
                ),
            }
            for o in options
        ]
        if choices and all(c["reason"] in ("audience_adults", "audience_juniors") for c in choices):
            continue
        last = await maybe_one(db, signups_repo.LAST_PHOTO_CONSENT_SQL, [p["id"]])
        row = _attendance(p["id"], my_registrations, choices, e["timezone"])
        family.append({**p, "lastPhotoConsent": last["consent"] if last else None, **row, "options": choices})
    return family, my_registrations


def _viewer_status(e: EventRow, state: SignupState, family: list[SignupPlayer], actor: Actor | None, is_host: bool) -> ViewerStatus:
    if not actor:
        return {
            "signedIn": False,
            "phoneVerified": False,
            "isHost": is_host,
            "eligible": False,
            "reason": "sign_in_required",
            "message": INELIGIBLE_MESSAGES["sign_in_required"],
        }
    if not actor["phoneVerified"]:
        return {
            "signedIn": True,
            "phoneVerified": False,
            "isHost": is_host,
            "eligible": False,
            "reason": "phone_not_verified",
            "message": INELIGIBLE_MESSAGES["phone_not_verified"],
        }
    if not state["open"] and state["reason"] and not any(o["inviteOpen"] for f in family for o in f["options"]):
        return {
            "signedIn": True,
            "phoneVerified": True,
            "isHost": is_host,
            "eligible": False,
            "reason": state["reason"],
            "message": closed_message(e, state["reason"]),
        }
    everyone = [o for f in family for o in f["options"]]
    if any(o["eligible"] for o in everyone):
        return {"signedIn": True, "phoneVerified": True, "isHost": is_host, "eligible": True, "reason": None, "message": None}
    first = next((o for o in everyone if o["reason"]), None)
    return {
        "signedIn": True,
        "phoneVerified": True,
        "isHost": is_host,
        "eligible": False,
        "reason": first["reason"] if first else None,
        "message": first["message"] if first else None,
    }
