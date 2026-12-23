from __future__ import annotations

import re
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core import json as codec
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.text import trim
from app.domains.events.repo import draws as repo
from app.domains.events.service.bracket import round_label, score_label, standings
from app.domains.events.service.draw_internals import (
    advance,
    bookers_of,
    build_matches,
    division_entries,
    require_match,
    seed_by_rating,
    shuffle,
    validate_sets,
    whose_match,
)
from app.domains.events.service.events import require_event_row
from app.domains.events.types import DrawMatch, DrawRound, DrawStanding
from app.domains.notifications.service.outbox import enqueue
from app.shared.time import format_session_range

if TYPE_CHECKING:
    from app.domains.events.types import DivisionRow, DrawEntry, DrawView, DrawViewer, Format, MatchRow, MatchTiebreak, NextMatch, Played, SetScore

BYE: DrawEntry = {"key": "bye", "names": ["Bye"], "ratings": [], "tiers": [], "seedRating": None, "seed": None, "registrationIds": []}


async def require_division(db: Db, option_id: str) -> DivisionRow:
    row = await maybe_one(db, repo.DIVISION_GET, [option_id])
    if row is None or not row.get("format"):
        raise fail.not_found("Division")
    row["event"] = await require_event_row(db, row["eventId"])
    return row


def public_name(name: str) -> str:
    parts = re.split(r"\s+", trim(name))
    first, rest = parts[0], parts[1:]
    return f"{first} {rest[-1][0]}." if rest else first


async def generate_draw(db: Db, d: DivisionRow, draw_format: Format, seeding: Literal["rating", "random"]) -> None:
    draw = await maybe_one(db, repo.DRAW_STATUS, [d["id"]])
    if draw and draw["status"] == "published":
        raise fail.conflict("The draw is published. Results are entered on it now.", {"reason": "draw_published"})
    paying = await db.query(repo.PAYING_COUNT, [d["id"]])
    count = paying[0]["paying"]
    if count:
        raise fail.conflict(
            f"{count} {'entry is' if count == 1 else 'entries are'} still paying or deciding on an offered spot. Wait for them to finish or expire.",
            {"reason": "entries_paying", "count": count},
        )
    await db.query(repo.CLEAR_SEEDS, [d["id"]])
    entries, unpaired = await division_entries(db, d)
    if unpaired:
        raise fail.conflict(
            f"{len(unpaired)} player{' has' if len(unpaired) == 1 else 's have'} no partner yet. Pair or remove them first.", {"reason": "unpaired_entries"}
        )
    if len(entries) < 2:
        raise fail.conflict("A draw needs at least two entries.", {"reason": "too_few_entries"})
    seeded = shuffle(entries) if seeding == "random" else seed_by_rating(entries, d.get("levelSystem") or "utr")
    await db.query(repo.UPSERT_DRAW, [d["id"], draw_format, seeding, len(entries)])
    await build_matches(db, d["id"], draw_format, seeded)
    await db.query(repo.EXPIRE_WAITLIST, [d["id"]])


async def set_seeds(db: Db, d: DivisionRow, order: list[str]) -> None:
    draw = await maybe_one(db, repo.DRAW_FORMAT, [d["id"]])
    if draw is None:
        raise fail.conflict("Generate the draw first.", {"reason": "no_draw"})
    if draw["status"] == "published":
        raise fail.conflict("The draw is published.", {"reason": "draw_published"})
    entries, _ = await division_entries(db, d, seeded=True)
    by_key = {entry["key"]: entry for entry in entries}
    if len(order) != len(entries) or len(set(order)) != len(order) or any(key not in by_key for key in order):
        raise fail.bad_request("List every entry exactly once.", {"reason": "seeds_invalid"})
    await db.query(repo.DRAW_MANUAL, [d["id"]])
    await build_matches(db, d["id"], draw["format"], [by_key[key] for key in order])


async def publish_draw(db: Db, d: DivisionRow) -> None:
    rows = await db.query(repo.PUBLISH_DRAW, [d["id"]])
    if not rows:
        raise fail.conflict("There’s no draft draw to publish.", {"reason": "no_draw"})
    people = await db.query(repo.DRAW_PEOPLE, [d["id"]])
    for person in people:
        await enqueue(
            db,
            {
                "userId": person["userId"],
                "kind": "draw.published",
                "title": f"Draw is out: {d['event']['title']}",
                "body": f"{d['label']}. See who you play and when.",
                "link": f"/e/{d['eventId']}/draws/{d['id']}",
                "dedupeKey": f"draw.published:{d['id']}:{person['userId']}",
            },
        )


async def schedule_match(db: Db, m: MatchRow, d: DivisionRow, starts_at: datetime | None, court: str | None) -> None:
    await db.query(repo.SCHEDULE_MATCH, [m["id"], starts_at, court])
    old = m["startsAt"]
    changed = (
        (old is None) != (starts_at is None) or (old is not None and starts_at is not None and clock.ms(old) != clock.ms(starts_at)) or m["court"] != court
    )
    published = await maybe_one(db, repo.DRAW_PUBLISHED, [m["optionId"]])
    if changed and published and starts_at:
        slot = format_session_range(starts_at, starts_at + timedelta(minutes=90), d["event"]["timezone"])
        when = f"{slot.partition(' – ')[0]}{f' · {court}' if court else ''}"
        for booker in await bookers_of(db, [m["a"], m["b"]]):
            await enqueue(
                db,
                {
                    "userId": booker["userId"],
                    "kind": "match.scheduled",
                    "title": d["event"]["title"],
                    "body": f"{whose_match(booker)}: {d['label']} · {when}.",
                    "link": f"/e/{d['eventId']}/draws/{d['id']}",
                    "dedupeKey": f"match.scheduled:{m['id']}:{booker['userId']}:{booker['whose']}:{clock.iso(starts_at)}:{court or ''}",
                },
            )


async def record_result(
    db: Db,
    m: MatchRow,
    by_user_id: str,
    *,
    outcome: Literal["default", "completed", "retired", "walkover"],
    winner: Literal["a", "b"],
    sets: list[SetScore] | None = None,
    match_tiebreak: MatchTiebreak | None = None,
) -> None:
    if not m.get("a") or not m.get("b") or m["a"] == "bye" or m["b"] == "bye":
        raise fail.conflict("Both sides have to be known first.", {"reason": "match_not_ready"})
    next_id = m.get("next")
    if next_id:
        nxt = await require_match(db, next_id)
        if nxt["status"] == "completed" and m.get("status") == "completed":
            raise fail.conflict("The next match already has a result; clear that first.", {"reason": "next_match_played"})
    validate_sets(sets, winner, outcome, match_tiebreak)
    await db.query(
        repo.RECORD_RESULT,
        [
            m["id"],
            outcome,
            winner,
            codec.text(sets) if sets is not None else None,
            codec.text(match_tiebreak) if match_tiebreak is not None else None,
            by_user_id,
        ],
    )
    await advance(db, m["id"])


async def clear_result(db: Db, m: MatchRow) -> None:
    if m.get("outcome") == "bye":
        raise fail.conflict("A bye can’t be cleared.", {"reason": "not_allowed"})
    next_id = m.get("next")
    if next_id:
        nxt = await require_match(db, next_id)
        if nxt["status"] == "completed":
            raise fail.conflict("The next match already has a result; clear that first.", {"reason": "next_match_played"})
        assert m["slot"] is not None
        await db.query(repo.clear_next_entry(m["slot"]), [next_id])
    await db.query(repo.CLEAR_RESULT, [m["id"]])


async def walkover_for(db: Db, registration_id: str) -> None:
    matches = await db.query(repo.WALKOVER_MATCHES, [registration_id])
    for m in matches:
        out = "a" if m.get("a") and registration_id in m["a"] else "b"
        other = m["b"] if out == "a" else m["a"]
        if not other or other == "bye":
            continue
        await db.query(repo.WALKOVER_SET, [m["id"], "b" if out == "a" else "a"])
        await advance(db, m["id"])


def build_rounds(rows: list[MatchRow], draw_format: Format, entry_for: Callable[[str | None], DrawEntry | None]) -> list[DrawRound]:
    total_rounds = max([0, *(row["round"] for row in rows)])
    rounds: list[DrawRound] = []
    for m in rows:
        rnd = next((item for item in rounds if item["round"] == m["round"]), None)
        if rnd is None:
            rnd = DrawRound(round=m["round"], label=round_label(draw_format, m["round"], total_rounds), matches=[])
            rounds.append(rnd)
        rnd["matches"].append(
            DrawMatch(
                id=m["id"],
                round=m["round"],
                roundLabel=rnd["label"],
                position=m["position"],
                a=entry_for(m["a"]),
                b=entry_for(m["b"]),
                startsAt=m["startsAt"],
                courtLabel=m["court"],
                status=m["status"],
                outcome=m["outcome"],
                sets=m["sets"],
                matchTiebreak=m["tb"],
                winner=m["winner"],
                scoreLabel=score_label(m["outcome"], m["winner"], m["sets"], m["tb"]),
            )
        )
    return rounds


def build_standings(draw_format: Format, rows: list[MatchRow], by_key: dict[str, DrawEntry], shown_entries: list[DrawEntry]) -> list[DrawStanding] | None:
    if draw_format != "round_robin":
        return None
    played: list[Played] = []
    for m in rows:
        if m["status"] == "completed" and m["winner"] and m["a"] and m["b"]:
            played.append({"a": m["a"], "b": m["b"], "winner": m["winner"], "sets": m["sets"] or [], "matchTiebreak": m["tb"]})
    return [
        DrawStanding(
            entry=by_key[item["key"]],
            played=item["played"],
            wins=item["wins"],
            losses=item["losses"],
            setsWon=item["setsWon"],
            setsLost=item["setsLost"],
            gamesWon=item["gamesWon"],
            gamesLost=item["gamesLost"],
            rank=item["rank"],
        )
        for item in standings([entry["key"] for entry in shown_entries], played)
    ]


async def draw_view(db: Db, d: DivisionRow, viewer: DrawViewer) -> DrawView:
    draw = await maybe_one(db, repo.DRAW_GET, [d["id"]])
    if draw is None or (draw["status"] == "draft" and not viewer.get("isHost")):
        raise fail.not_found("Draw")
    entries, _ = await division_entries(db, d, seeded=True)
    juniors = {row["id"] for row in await db.query(repo.DRAW_JUNIORS, [d["id"]])}
    own = viewer.get("ownRegistrationIds") or []

    def show(entry: DrawEntry) -> DrawEntry:
        if viewer.get("isHost"):
            return entry
        shown: DrawEntry = {
            **entry,
            "names": [
                public_name(name)
                if i < len(entry["registrationIds"]) and entry["registrationIds"][i] in juniors and entry["registrationIds"][i] not in own
                else name
                for i, name in enumerate(entry["names"])
            ],
        }
        shown.pop("noPhotos", None)
        return shown

    by_key = {entry["key"]: show(entry) for entry in entries}

    def entry_for(key: str | None) -> DrawEntry | None:
        if key == "bye":
            return BYE
        return by_key.get(key) if key else None

    rows = await db.query(repo.DRAW_MATCHES, [d["id"]])
    rounds = build_rounds(rows, draw["format"], entry_for)
    shown_entries = sorted(by_key.values(), key=lambda entry: entry["seed"] if entry["seed"] is not None else 999)
    table = build_standings(draw["format"], rows, by_key, shown_entries)
    return {
        "eventId": d["eventId"],
        "optionId": d["id"],
        "divisionLabel": d["label"],
        "timezone": d["event"]["timezone"],
        "format": draw["format"],
        "status": draw["status"],
        "entries": shown_entries,
        "rounds": rounds,
        "standings": table,
        "permissions": {"canRunDraw": viewer.get("canRunDraw") or False, "canScore": viewer.get("canScore") or False},
    }


async def next_match_for(db: Db, registration_id: str, d: DivisionRow | None) -> NextMatch | None:
    if d is None:
        return None
    m = await maybe_one(db, repo.NEXT_MATCH, [registration_id, d["id"]])
    if m is None:
        return None
    view = await draw_view(db, d, {"isHost": False, "ownRegistrationIds": [registration_id], "canRunDraw": False, "canScore": False})
    match = next((item for rounds in view["rounds"] for item in rounds["matches"] if item["id"] == m["id"]), None)
    if match is None:
        return {"optionId": d["id"], "divisionLabel": d["label"]}
    return {**match, "optionId": d["id"], "divisionLabel": d["label"]}
