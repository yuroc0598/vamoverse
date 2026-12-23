from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.domains.chat.repo import group_details_edit as repo
from app.domains.chat.service.group_details import facts_for, own_details, shown_description, shown_place, shown_time
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import DetailsChanged, GroupDetailsEdit, PlaceRef


def _trimmed(value: str | None) -> str | None:
    return text.trim(value or "") or None


def _same_place(current: PlaceRef | None, wanted: PlaceRef) -> bool:
    return (
        bool(current)
        and _trimmed(current["name"]) == wanted["name"]
        and _trimmed(current.get("note")) == (wanted["note"] if wanted.get("note") is not None else None)
    )


async def _owner_of(db: Db, actor: Actor, thread_id: str) -> Literal["offering", "event", "group"]:
    convo = await maybe_one(db, repo.OWNER_OF_SQL, [thread_id, actor["userId"]])
    if convo is None:
        raise fail.not_found("Conversation")
    owner = convo["providerUserId"] is not None and convo["providerUserId"] == actor["userId"]
    if not owner:
        if convo["participant"]:
            raise fail.forbidden()
        raise fail.not_found("Conversation")
    if convo["kind"] not in ("offering", "event", "group"):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    if convo["ended"]:
        raise fail.forbidden("This group has ended.", {"reason": "group_ended"})
    return convo["kind"]


async def update_group_details(actor: Actor, edit: GroupDetailsEdit) -> DetailsChanged:
    async with tx() as t:
        kind = await _owner_of(t, actor, edit["threadId"])
        facts = await facts_for(t, kind, edit["threadId"])
        own = await own_details(t, edit["threadId"], True)
        time_text = own["timeText"] if own else None
        place_name = own["placeName"] if own else None
        place_note = own["placeNote"] if own else None
        description = own["description"] if own else None
        plan = own["plan"] if own else None
        changed = False
        if edit["time"] != _trimmed(shown_time(own, facts)):
            time_text = None if edit["time"] == _trimmed(facts["time"]) else edit["time"]
            changed = True
        if not _same_place(shown_place(own, facts), edit["place"]):
            derived = _same_place(facts["place"], edit["place"])
            place_name = None if derived else edit["place"]["name"]
            place_note = None if derived else edit["place"]["note"]
            changed = True
        if edit["description"] != _trimmed(shown_description(own, facts)):
            if edit["description"] is None:
                description = None if facts["description"] is None else ""
            elif edit["description"] == _trimmed(facts["description"]):
                description = None
            else:
                description = edit["description"]
            changed = True
        if edit["plan"] != _trimmed(own["plan"] if own else None):
            plan = edit["plan"]
            changed = True
        if not changed:
            return {"changed": False}
        await t.query(repo.UPSERT_DETAILS, [edit["threadId"], time_text, place_name, place_note, description, plan])
        return {"changed": True}
