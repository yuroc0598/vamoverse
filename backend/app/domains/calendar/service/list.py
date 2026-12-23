import re
from datetime import datetime
from typing import Literal

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.numbers import round_half_up
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.service.series_span import span_text
from app.domains.calendar.repo import list as repo
from app.domains.calendar.service.calendar_text import offering_kind, series_range, short_clock, short_range, time_range_text, valid_time_zone, zone_name
from app.domains.calendar.service.coach_week import load_entries
from app.domains.calendar.service.scopes import is_hitting_only, plays_as_self
from app.domains.calendar.types import (
    BookingItem,
    BookingListRow,
    CalendarChip,
    CalendarEmpty,
    CalendarList,
    Entry,
    ItemCtx,
    ListItem,
    PayInfo,
    PayTagRow,
    SeriesInfo,
    SignupItem,
    SignupListRow,
    StatusInfo,
    TeachItem,
    Whose,
    WhoseLookup,
    ZoneStamp,
)
from app.domains.payments.service.order_status import group_status_of, pending_groups
from app.domains.payments.types import StatusGroup
from app.shared import time as time_
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import CALENDAR_LIST_COPY, CALENDAR_NOUNS

MAX_SPAN = 366

OPEN_SERIES = frozenset({"invited", "requested", "waitlisted", "offered", "held"})


async def whose_lookup(db: Db, actor: Actor) -> WhoseLookup:
    kids = await db.query(repo.KIDS, [actor["userId"]])
    plays = await plays_as_self(db, actor["userId"])
    hitting_only = await is_hitting_only(db, actor["providerId"]) if actor["providerId"] else False
    teach: Whose | None = (
        {"key": "teach", "label": CALENDAR_LIST_COPY["paidHitting"] if hitting_only else CALENDAR_LIST_COPY["teach"], "color": 0}
        if actor["providerId"]
        else None
    )
    me: Whose = {"key": "me", "label": CALENDAR_LIST_COPY["me"], "color": 1}
    photos = {k["id"]: k["photo"] for k in kids}
    self_rows = await db.query(repo.SELF_PHOTO, [actor["userId"]])
    self_photo = self_rows[0]["photo"] if self_rows else None
    kid_map: dict[str, Whose] = {k["id"]: {"key": k["id"], "label": first_name(k["name"]), "color": 2 + i} for i, k in enumerate(kids)}
    kinds: list[CalendarChip] = [
        *([CalendarChip(key=teach["key"], label=teach["label"], color=teach["color"])] if teach else []),
        *([CalendarChip(key=me["key"], label=CALENDAR_LIST_COPY["play"], color=me["color"], photoUrl=self_photo)] if plays else []),
        *[CalendarChip(key=k["key"], label=k["label"], color=k["color"], photoUrl=photos.get(k["key"])) for k in kid_map.values()],
    ]
    return {
        "teach": teach,
        "me": me,
        "kids": kid_map,
        "chips": ([{"key": "all", "label": CALENDAR_LIST_COPY["all"], "color": None}, *kinds] if len(kinds) > 1 else []),
    }


def pay_tag(row: PayTagRow) -> PayInfo | None:
    if row["price"] <= 0 or row["status"] in ("held", "waitlisted", "requested"):
        return None
    if row["paymentStatus"] in ("paid", "paid_external", "credit", "waived", "refunded"):
        return {"key": "paid", "label": CALENDAR_LIST_COPY["paid"]}
    if row["payMethod"] == "cash":
        return {"key": "pay_at_court", "label": CALENDAR_LIST_COPY["payAtCourt"]}
    if row["payMethod"] == "card" and row["cardTiming"] and row["cardTiming"] != "at_booking":
        return None
    return {"key": "not_paid", "label": CALENDAR_LIST_COPY["notPaid"]}


def status_of(status: str, coach: str, until: datetime | None, tz: str) -> StatusInfo | None:
    if status == "invited":
        return {"key": status, "label": CALENDAR_LIST_COPY["invited"]}
    if status == "requested":
        return {"key": status, "label": fill(CALENDAR_LIST_COPY["requested"], coach=first_name(coach))}
    if status == "waitlisted":
        return {"key": status, "label": CALENDAR_LIST_COPY["waitlisted"]}
    if status == "offered":
        return {"key": status, "label": fill(CALENDAR_LIST_COPY["offered"], time=short_clock(until, tz)) if until else CALENDAR_LIST_COPY["waitlisted"]}
    if status == "held":
        return {
            "key": status,
            "label": fill(CALENDAR_LIST_COPY["held"], time=short_clock(until, tz)) if until else CALENDAR_LIST_COPY["held"].replace(" until {time}", ""),
        }
    if status == "attended":
        return {"key": status, "label": CALENDAR_LIST_COPY["attended"]}
    if status == "no_show":
        return {"key": status, "label": CALENDAR_LIST_COPY["noShow"]}
    return None


def place_at(view_tz: str | None, tz: str, at: datetime, ends_at: datetime) -> ZoneStamp:
    shown = view_tz or tz
    return {
        "timezone": tz,
        "zoneNote": zone_name(tz) if view_tz and view_tz != tz else None,
        "date": time_.zoned_parts(at, shown)["date"],
        "timeText": time_range_text(at, ends_at, shown),
    }


def teach_item(e: Entry, who: WhoseLookup, view_tz: str | None, tz: str) -> TeachItem | None:
    if e["item"]["kind"] == "booking":
        return None
    whose = who["teach"]
    assert whose is not None
    if e["item"]["open"] and e["offeringKind"] in ("private", "hitting") and not e["item"].get("isInvite"):
        return None
    it = e["item"]
    title = fill(CALENDAR_LIST_COPY["campDay"], title=it["title"], n=re.sub(r"\ADay (\d+) of \d+\Z", r"\1", it["dayText"])) if it["dayText"] else it["title"]
    kind: dict[str, Literal["lesson", "group", "hitting", "camp", "tournament"]] = {
        "lesson": "lesson",
        "group_lesson": "group",
        "hitting": "hitting",
        "camp": "camp",
        "tournament": "tournament",
    }
    item: TeachItem = {
        "id": it["id"],
        "kind": kind[it["kind"]],
        "startsAt": it["startsAt"],
        "endsAt": it["endsAt"],
        **place_at(view_tz, tz, it["startsAt"], it["endsAt"]),
        "title": title,
        "place": it["place"],
        "who": it["who"],
        "whose": whose,
        "pay": None,
        "payTag": it["payTag"],
        "photoUrl": it["photoUrl"],
        "notPaid": it["notPaid"],
        "status": {"key": "cancelled", "label": CALENDAR_LIST_COPY["cancelled"]}
        if it["cancelled"]
        else ({"key": "late_cancelled", "label": it["statusLabel"]} if it["statusLabel"] else None),
        "alerts": it["alerts"],
        "clash": None,
        "path": f"/sessions/{it['link']['sessionId']}" if it["link"]["sessionId"] else f"/events/{it['link']['eventId']}",
        "link": it["link"],
        "invitees": it.get("invitees") or [],
        "isInvite": it.get("isInvite") or False,
    }
    return item


def build_series_map(bookings: list[BookingListRow]) -> dict[str, SeriesInfo]:
    series_by_key: dict[str, SeriesInfo] = {}
    groups: dict[str, list[BookingListRow]] = {}
    for b in bookings:
        if b["status"] not in OPEN_SERIES:
            continue
        key = f"{b['offeringId']}|{b['playerId'] or ''}"
        groups.setdefault(key, []).append(b)
    for key, members in groups.items():
        if len(members) < 2:
            continue
        tz = members[0]["timezone"]
        span_text_out = span_text([{"startsAt": m["startsAt"]} for m in members], tz)
        start_date = time_.zoned_parts(members[0]["startsAt"], tz)["date"]
        end_date = time_.zoned_parts(members[-1]["startsAt"], tz)["date"]
        total = sum(m["price"] for m in members)
        time_span = short_range(members[0]["startsAt"], members[0]["endsAt"], tz)
        date_span = series_range(start_date, end_date, span_text_out["range"])
        series_by_key[key] = {
            "count": len(members),
            "startDate": start_date,
            "endDate": end_date,
            "label": f"{span_text_out['days']} {time_span} · {len(members)} lessons · {date_span}",
            "totalPriceCents": total,
            "priceText": format_money(total) if total > 0 else "Free",
            "firstBookingId": members[0]["id"],
            "offeringId": members[0]["offeringId"],
        }
    return series_by_key


def pay_of(claims: list[StatusGroup], kind: Literal["booking", "registration"], row_id: str, fallback: PayInfo | None) -> PayInfo | None:
    status = group_status_of(claims, {"kind": kind, "id": row_id}, "pay")
    if status and status["state"] == "sent":
        return {"key": "sent", "label": status["label"]}
    return fallback


def booking_item(b: BookingListRow, item_ctx: ItemCtx) -> BookingItem:
    who = item_ctx["who"]
    view_tz = item_ctx["view_tz"]
    claims = item_ctx["claims"]
    mates = item_ctx["mates"]
    series_by_key = item_ctx["series_by_key"]
    whose = who["me"] if b["self"] else who["kids"].get(b["playerId"] or "") or who["me"]
    item: BookingItem = {
        "id": f"booking:{b['id']}",
        "kind": offering_kind(b["kind"]),
        "kindDetail": b["kind"],
        "priceCents": b["price"],
        "startsAt": b["startsAt"],
        "endsAt": b["endsAt"],
        **place_at(view_tz, b["timezone"], b["startsAt"], b["endsAt"]),
        "title": b["title"],
        "place": b["place"],
        "who": b["coach"] if whose["key"] == "me" else fill(CALENDAR_LIST_COPY["kidWho"], kid=first_name(b["playerName"]), coach=b["coach"]),
        "whose": whose,
        "pay": pay_of(claims, "booking", b["id"], pay_tag(b)),
        "payTag": None,
        "photoUrl": b["minePhoto"],
        "notPaid": None,
        "status": {"key": "cancelled", "label": CALENDAR_LIST_COPY["cancelled"]}
        if b["cancelled"]
        else status_of(b["status"], b["coach"], b["holdUntil"] if b["status"] == "held" else b["offerUntil"], view_tz or b["timezone"]),
        "alerts": [],
        "clash": None,
        "path": f"/b/{b['id']}",
        "link": {"sessionId": b["sessionId"], "eventId": None, "dayId": None, "bookingId": b["id"], "registrationId": None},
        "invitees": [],
        "isInvite": b["status"] == "invited",
        "series": series_by_key.get(f"{b['offeringId']}|{b['playerId'] or ''}") if b["status"] in OPEN_SERIES else None,
        "whoPhotos": (mates.get(b["sessionId"]) or [])[:3],
        "whoTotal": len(mates.get(b["sessionId"]) or []),
    }
    return item


def signup_item(r: SignupListRow, item_ctx: ItemCtx) -> SignupItem:
    who = item_ctx["who"]
    view_tz = item_ctx["view_tz"]
    claims = item_ctx["claims"]
    whose = who["me"] if r["self"] else who["kids"].get(r["playerId"] or "") or who["me"]
    coach = r["coach"] or ""
    item: SignupItem = {
        "id": f"signup:{r['id']}:{r['dayId']}",
        "kind": "tournament" if r["kind"] == "match" else "camp",
        "priceCents": r["price"],
        "startsAt": r["startsAt"],
        "endsAt": r["endsAt"],
        **place_at(view_tz, r["timezone"], r["startsAt"], r["endsAt"]),
        "title": fill(CALENDAR_LIST_COPY["campDay"], title=r["title"], n=str(r["dayNumber"])) if r["dayCount"] > 1 else r["title"],
        "place": r["place"],
        "who": coach if whose["key"] == "me" else fill(CALENDAR_LIST_COPY["kidWho"], kid=first_name(r["playerName"]), coach=coach),
        "whose": whose,
        "pay": pay_of(
            claims,
            "registration",
            r["id"],
            pay_tag(PayTagRow(price=r["price"], status=r["status"], paymentStatus=r["paymentStatus"], payMethod=r["payMethod"], cardTiming="at_booking")),
        ),
        "payTag": None,
        "photoUrl": r["minePhoto"],
        "notPaid": None,
        "status": status_of(r["status"], coach, r["holdUntil"] if r["status"] == "held" else r["offerUntil"], view_tz or r["timezone"]),
        "alerts": [],
        "clash": None,
        "path": f"/r/{r['id']}",
        "link": {"sessionId": None, "eventId": r["eventId"], "dayId": r["dayId"], "bookingId": None, "registrationId": r["id"]},
        "invitees": [],
        "isInvite": False,
        "whoPhotos": [],
        "whoTotal": 0,
    }
    return item


def mark_clashes(items: list[ListItem], view_tz: str | None) -> None:
    live = [i for i in items if (i["status"] or {}).get("key") != "cancelled"]
    for item in live:
        other = next(
            (
                o
                for o in live
                if o is not item
                and not (
                    (o["link"]["sessionId"] is not None and o["link"]["sessionId"] == item["link"]["sessionId"])
                    or (o["link"]["dayId"] is not None and o["link"]["dayId"] == item["link"]["dayId"])
                )
                and clock.ms(o["startsAt"]) < clock.ms(item["endsAt"])
                and clock.ms(item["startsAt"]) < clock.ms(o["endsAt"])
            ),
            None,
        )
        if not other:
            continue
        noun = CALENDAR_NOUNS[other["kind"]]
        if other["whose"]["key"] in ("me", "teach"):
            what = fill(CALENDAR_LIST_COPY["yourThing"], noun=noun)
        else:
            what = fill(CALENDAR_LIST_COPY["kidThing"], kid=other["whose"]["label"], noun=noun)
        item["clash"] = fill(CALENDAR_LIST_COPY["clash"], what=what, time=short_clock(other["startsAt"], view_tz or other["timezone"]))


async def calendar_list(db: Db, actor: Actor, *, from_: str, to: str, timezone: str | None = None) -> CalendarList:
    view_tz = valid_time_zone(timezone) or await fallback_zone(db, actor)
    range_tz = view_tz if view_tz is not None else "UTC"
    today = time_.today_in(range_tz, clock.business_now())
    from_ = max(from_, time_.add_days(today, -366))
    to = min(to, time_.add_days(today, 366))
    span = (
        round_half_up((datetime.fromisoformat(f"{to}T00:00:00+00:00").timestamp() - datetime.fromisoformat(f"{from_}T00:00:00+00:00").timestamp()) / 86_400) + 1
    )
    if span < 1 or span > MAX_SPAN:
        raise fail.bad_request(CALENDAR_LIST_COPY["rangeTooBig"], {"reason": "range_invalid"})
    start = time_.zoned_to_utc(from_, "00:00", range_tz)
    end = time_.zoned_to_utc(time_.add_days(to, 1), "00:00", range_tz)
    who = await whose_lookup(db, actor)
    items: list[ListItem] = []

    if actor["providerId"] and who["teach"]:
        tz_row = await maybe_one(db, repo.PROVIDER_TZ, [actor["providerId"]])
        assert tz_row is not None
        tz = tz_row["tz"]
        for e in await load_entries(db, actor["providerId"], actor["userId"], from_, to, range_tz):
            item = teach_item(e, who, view_tz, tz)
            if item:
                items.append(item)
    bookings = await db.query(repo.bookings_sql(), [actor["userId"], start, end])
    signups = await db.query(repo.signups_sql(), [actor["userId"], start, end])
    claims = (await pending_groups(db, actor, {"bookingIds": [b["id"] for b in bookings], "registrationIds": list({r["id"] for r in signups})}))["groups"]

    group_session_ids = list({b["sessionId"] for b in bookings if b["kind"] == "group"})
    mate_rows = await db.query(repo.MATES, [actor["userId"], group_session_ids]) if group_session_ids else []
    mates: dict[str, list[str]] = {}
    for m in mate_rows:
        photos = mates.setdefault(m["sessionId"], [])
        if m["photo"] and m["photo"] not in photos:
            photos.append(m["photo"])
    series_by_key = build_series_map(bookings)
    item_ctx: ItemCtx = {"who": who, "view_tz": view_tz, "claims": claims, "mates": mates, "series_by_key": series_by_key}
    for b in bookings:
        items.append(booking_item(b, item_ctx))
    for r in signups:
        items.append(signup_item(r, item_ctx))
    items.sort(key=lambda i: (clock.ms(i["startsAt"]), i["id"]))
    mark_clashes(items, view_tz)
    return {
        "today": today,
        "chips": who["chips"],
        "items": items,
        "empty": None if items else await empty_state(db, actor),
        "nextDate": await next_date(db, actor, end, range_tz),
    }


async def fallback_zone(db: Db, actor: Actor) -> str | None:
    row = await maybe_one(db, repo.FALLBACK_ZONE, [actor["userId"], actor["providerId"], clock.fixture_business_now()])
    if row is None:
        return None
    return valid_time_zone(row["saved"]) or valid_time_zone(row["coach"]) or valid_time_zone(row["nearest"])


async def empty_state(db: Db, actor: Actor) -> CalendarEmpty | None:
    found = await maybe_one(db, repo.EMPTY_STATE, [actor["userId"], actor["providerId"]])
    if found:
        return None
    if actor["providerId"]:
        return {"text": CALENDAR_LIST_COPY["newCoach"], "action": {"label": CALENDAR_LIST_COPY["addFirst"], "path": "/offerings/new"}}
    return {"text": CALENDAR_LIST_COPY["nothingYet"], "action": {"label": CALENDAR_LIST_COPY["findCoach"], "path": "/find"}}


async def next_date(db: Db, actor: Actor, after: datetime, tz: str) -> str | None:
    row = await maybe_one(db, repo.next_date_sql(), [actor["userId"], actor["providerId"], after])
    if not row or not row["at"]:
        return None
    return time_.zoned_parts(row["at"], tz)["date"]
