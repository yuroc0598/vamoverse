from __future__ import annotations

from typing import TYPE_CHECKING

from pydantic import TypeAdapter, ValidationError

from app.core import settings
from app.core.db import Db
from app.core.errors import fail
from app.core.fields import refusal_in
from app.core.ids import new_id
from app.domains.accounts.service.contact import normalize_email, normalize_phone
from app.domains.students.repo import importing as repo
from app.domains.students.schemas import NewClientInvites, NewContact
from app.shared.contacts import parse_contacts
from app.shared.phone import format_phone
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.students.types import Failure, ImportPreview, ImportResult, Invite

contact_row = TypeAdapter(NewContact)

MAX_PENDING_INVITES = 2000
MAX_IMPORT_ROWS = 500


async def import_invites(db: Db, provider_id: str, rows: list[NewContact]) -> ImportResult:
    pending = (await db.query(repo.PENDING_COUNT_SQL, [provider_id]))[0]["n"]
    if pending + len(rows) > MAX_PENDING_INVITES:
        raise fail.conflict(f"You can have up to {MAX_PENDING_INVITES} pending invites. Remove some first.")
    result: ImportResult = {"added": 0, "duplicates": 0, "failed": [], "skipped": []}
    [coach] = await db.query(repo.COACH_PHONE_SQL, [provider_id])
    for row in rows:
        try:
            if not row.email and not row.phone:
                raise fail.bad_request("Needs an email or phone number")
            if row.phone and normalize_phone(row.phone) == coach["phone"]:
                raise fail.bad_request(MESSAGE_COPY["ownPage"])
            inserted = await db.query(repo.INSERT_INVITE_SQL, [new_id("inv"), provider_id, row.name, normalize_email(row.email), normalize_phone(row.phone)])
            if inserted:
                result["added"] += 1
            else:
                result["duplicates"] += 1
        except Exception as error:
            result["failed"].append({"name": row.name, "reason": str(error)})
    return result


def preview_invite_text(text: str) -> ImportPreview:
    parsed = parse_contacts(text)
    rows = parsed["rows"][:MAX_IMPORT_ROWS]
    return {"rows": rows, "skipped": parsed["skipped"], "ready": len(rows), "repeated": 0, "already": 0}


async def preview_invite_counts(db: Db, provider_id: str, text: str) -> ImportPreview:
    parsed = parse_contacts(text)
    rows = parsed["rows"][:MAX_IMPORT_ROWS]
    emails = sorted({e for e in (normalize_email(r["email"]) for r in rows) if e})
    phones = sorted({p for p in (normalize_phone(r["phone"]) for r in rows) if p})
    known: set[str] = set()
    for hit in await db.query(repo.KNOWN_CONTACTS_SQL, [provider_id, emails, phones]):
        if hit["email"]:
            known.add(str(hit["email"]).lower())
        if hit["phone"]:
            known.add(str(hit["phone"]))
    ready = repeated = already = 0
    seen: set[str] = set()
    for row in rows:
        ids = {i for i in (normalize_email(row["email"]), normalize_phone(row["phone"])) if i}
        if ids & seen:
            repeated += 1
        elif ids & known:
            already += 1
        else:
            ready += 1
        seen |= ids
    return {"rows": rows, "skipped": parsed["skipped"], "ready": ready, "repeated": repeated, "already": already}


async def add_client_invites(db: Db, provider_id: str, wish: NewClientInvites) -> ImportResult:
    if "text" in wish.model_fields_set:
        assert wish.text is not None
        return await import_invite_text(db, provider_id, wish.text)
    assert wish.contacts is not None
    return await import_invites(db, provider_id, wish.contacts)


async def import_invite_text(db: Db, provider_id: str, text: str) -> ImportResult:
    parsed = parse_contacts(text)
    rows = parsed["rows"]
    skipped = parsed["skipped"]
    if not rows:
        raise fail.bad_request("Each line needs a name and an email or phone number." if skipped else "Paste at least one contact.")
    if len(rows) > MAX_IMPORT_ROWS:
        raise fail.bad_request(f"Import up to {MAX_IMPORT_ROWS} contacts at a time.")
    valid: list[NewContact] = []
    failed: list[Failure] = []
    for row in rows:
        try:
            valid.append(contact_row.validate_python({name: value for name, value in row.items() if value is not None}))
        except ValidationError as error:
            failed.append({"name": row["name"], "reason": refusal_in(error) or "Could not add"})
    result = await import_invites(db, provider_id, valid) if valid else {"added": 0, "duplicates": 0, "failed": [], "skipped": []}
    return {"added": result["added"], "duplicates": result["duplicates"], "failed": [*failed, *result["failed"]], "skipped": skipped}


def _invite_text(invitee_name: str, coach_name: str, join_url: str) -> dict[str, str]:
    return {
        "subject": f"Book with {coach_name}",
        "message": f"Hi {invitee_name.split(' ')[0]}, it\u2019s {coach_name}. I\u2019m using Vamoverse for lessons now. Book and pay here: {join_url}",
    }


async def list_invites(db: Db, provider_id: str) -> list[Invite]:
    rows = await db.query(repo.LIST_INVITES_SQL, [provider_id])
    out: list[Invite] = []
    for r in rows:
        text = _invite_text(r["name"], r["coachName"], invite_url(r["slug"], r["code"]))
        out.append(
            {
                "id": r["id"],
                "name": r["name"],
                "email": r["email"],
                "phone": r["phone"],
                "createdAt": r["createdAt"],
                "phoneText": format_phone(r["phone"]),
                "subject": text["subject"],
                "message": text["message"],
            }
        )
    return out


def invite_url(slug: str, code: str) -> str:
    return f"{settings.app_url()}/p/{slug}?invite={code}"


async def remove_invite(db: Db, provider_id: str, invite_id: str) -> None:
    await db.query(repo.REMOVE_INVITE_SQL, [invite_id, provider_id])
