from __future__ import annotations

import importlib
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import clock
from app.core.db import Db
from app.domains.events.repo import cohost_invites as repo
from app.domains.events.service import views as views_svc
from app.shared.names import first_name
from app.shared.wording import COHOST_POWERS_SHORT

if TYPE_CHECKING:
    from app.domains.events.types import CohostInviteCard

CohostCardState = Literal["open", "waiting", "accepted", "declined", "denied", "withdrawn", "taken_off", "left", "ended", "event_cancelled"]


def invite_state(host_status: str, event_status: str, ended_as: str | None = None) -> CohostCardState:
    if host_status in ("declined", "removed"):
        return ended_as if ended_as in ("declined", "denied", "withdrawn", "taken_off", "left") else "ended"
    if event_status == "cancelled":
        return "event_cancelled"
    if host_status == "pending_host_approval":
        return "waiting"
    if host_status == "accepted":
        return "accepted"
    return "open"


def _instant(text: str) -> str:
    return clock.iso(datetime.fromisoformat(text))


async def cards(db: Db, host_ids: list[str], viewer_id: str) -> list[CohostInviteCard]:
    if not host_ids:
        return []
    out: list[CohostInviteCard] = []
    for row in await db.query(repo.CARDS_SQL, [host_ids]):
        if viewer_id != row["inviteeId"] and viewer_id != row["inviterId"]:
            continue
        state = invite_state(row["hostStatus"], row["eventStatus"], row["endedAs"])
        inviter = row["inviterName"] or ""
        days = row["days"] if isinstance(row["days"], list) else []
        out.append(
            {
                "hostId": row["hostId"],
                "eventId": row["eventId"],
                "title": row["title"],
                "kind": row["kind"],
                "days": [{"startsAt": _instant(d["startsAt"]), "endsAt": _instant(d["endsAt"])} for d in days],
                "timezone": row["timezone"],
                "place": row["place"],
                "inviter": {"userId": row["inviterId"], "name": inviter, "photoUrl": row["inviterPhoto"]},
                "invitee": {"userId": row["inviteeUserId"], "name": row["inviteeName"] or "", "photoUrl": row["inviteePhoto"]},
                "powersText": views_svc.cohost_powers_text(row["kind"], first_name(inviter)),
                "powersShort": COHOST_POWERS_SHORT,
                "state": state,
                "canAnswer": state == "open" and viewer_id == row["inviteeId"],
                "path": f"/events/{row['eventId']}",
            }
        )
    return out


async def post_invite_card(t: Db, host_id: str, by_user_id: str, to_user_id: str | None) -> None:
    if to_user_id is None:
        return
    try:
        cards_mod: Any = importlib.import_module("app.domains.chat.service.cohost_cards")
    except ModuleNotFoundError as err:
        if err.name != "app.domains.chat.service.cohost_cards":
            raise
        return
    await cards_mod.post_cohost_invite(t, host_id, by_user_id, to_user_id)
