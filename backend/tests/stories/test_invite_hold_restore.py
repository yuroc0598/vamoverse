from datetime import datetime, timedelta

import httpx
import pytest

from app.core import db
from app.core.db import tx
from app.domains.events.service.registration_payments import on_registration_order_paid
from app.domains.events.service.registration_records import lock_registration
from app.domains.events.service.waitlist import _settle_due_reg, expire_registration_holds
from tests import world
from tests.stories.conftest import business_at, keyed
from tests.stories.test_invite_after_deadline import _invite, _iso, _setup


async def _claim_card(api: httpx.AsyncClient, phone: dict[str, str], event_id: str, option_id: str, kids: list[str], tag: str) -> None:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"{tag}-{event_id}"},
        json={"entries": [{"playerId": kid, "optionId": option_id} for kid in kids], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]


async def _status(event_id: str, player_id: str) -> tuple[str, object]:
    [reg] = await db.db.query(
        'SELECT status, offer_expires_at AS "offer" FROM event_registrations WHERE event_id = $1 AND player_id = $2', [event_id, player_id]
    )
    return reg["status"], reg["offer"]


async def _todo_ids(phone: dict[str, str], api: httpx.AsyncClient) -> list[str]:
    thread = (await api.get("/v1/todo/thread", headers=phone)).json()
    return [i["id"] for i in thread["open"]]


async def _done_outcome(user_id: str, item_id: str) -> str | None:
    rows = await db.db.query("SELECT outcome FROM todo_done WHERE user_id = $1 AND item_id = $2", [user_id, item_id])
    return rows[0]["outcome"] if rows else None


@pytest.mark.parametrize("path", ["release", "background"])
async def test_abandoned_hold_reopens_the_invite(api: httpx.AsyncClient, database: db.Db, path: str) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], f"ab-{path}")
    assert (await _status(event_id, noah["id"]))[0] == "held"
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    if path == "release":
        assert (await api.post(f"/v1/registrations/{reg['id']}/release-checkout", headers=keyed(phone), json={})).is_success
    else:
        business_at(_iso(datetime.now() + timedelta(minutes=31)))
        assert await expire_registration_holds(db.db) >= 1
    status, offer = await _status(event_id, noah["id"])
    assert status == "invited"
    assert offer is not None
    assert f"event_invite:{reg['id']}" in await _todo_ids(phone, api)
    [dave] = await db.db.query("SELECT guardian_user_id AS id FROM players WHERE id = $1", [noah["id"]])
    assert await _done_outcome(dave["id"], f"event_invite:{reg['id']}") is None
    stale = await db.db.query("SELECT status FROM payments WHERE registration_id = $1", [reg["id"]])
    assert {p["status"] for p in stale} <= {"canceled"}
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], f"ab2-{path}")
    assert (await _status(event_id, noah["id"]))[0] == "held"
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) + timedelta(seconds=60)))
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg["id"]])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
    assert (await _status(event_id, noah["id"]))[0] == "expired"


async def test_background_expiry_restores_a_family_order(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    await _invite(api, alex, event_id, option_id, leo["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"], leo["id"]], "fam")
    business_at(_iso(datetime.now() + timedelta(minutes=31)))
    assert await expire_registration_holds(db.db) >= 2
    assert (await _status(event_id, noah["id"]))[0] == "invited"
    assert (await _status(event_id, leo["id"]))[0] == "invited"
    waiting = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND status = 'waitlisted'", [event_id])
    assert waiting == []


async def test_final_expiry_rewrites_done(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], "fin")
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    [dave] = await db.db.query("SELECT guardian_user_id AS id FROM players WHERE id = $1", [noah["id"]])
    assert (await _done_outcome(dave["id"], f"event_invite:{reg['id']}") or "").startswith("Signed up")
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) + timedelta(seconds=60)))
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [reg["id"]])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
    assert (await _status(event_id, noah["id"]))[0] == "expired"
    assert await _done_outcome(dave["id"], f"event_invite:{reg['id']}") == "This invite expired"
    assert f"event_invite:{reg['id']}" not in await _todo_ids(phone, api)


async def test_ordinary_abandoned_hold_still_expires(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _, phone, _, leo, _, _, _ = await _setup(api)
    camp = await world.camp(
        teacher,
        methods=["card"],
        audience="juniors",
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    plain_id, plain_opt = camp["event"]["id"], camp["options"][0]["id"]
    made = await api.post(
        f"/v1/events/{plain_id}/registrations",
        headers={**phone, "Idempotency-Key": f"plain-{plain_id}"},
        json={"entries": [{"playerId": leo["id"], "optionId": plain_opt}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    assert (await _status(plain_id, leo["id"]))[0] == "held"
    business_at(_iso(datetime.now() + timedelta(minutes=31)))
    assert await expire_registration_holds(db.db) >= 1
    assert (await _status(plain_id, leo["id"]))[0] == "expired"


async def test_job_settles_a_no_click_hold_at_answer_by(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) - timedelta(minutes=10)))
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], "nock")
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) + timedelta(seconds=60)))
    assert await expire_registration_holds(db.db) >= 1
    assert (await _status(event_id, noah["id"]))[0] == "expired"
    [dave] = await db.db.query("SELECT guardian_user_id AS id FROM players WHERE id = $1", [noah["id"]])
    assert await _done_outcome(dave["id"], f"event_invite:{reg['id']}") == "This invite expired"
    stale = await db.db.query("SELECT status FROM payments WHERE registration_id = $1", [reg["id"]])
    assert {p["status"] for p in stale} <= {"canceled"}
    assert await expire_registration_holds(db.db) == 0
    assert (await _status(event_id, noah["id"]))[0] == "expired"


async def test_job_at_exact_answer_by_settles(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) - timedelta(minutes=10)))
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], "exact")
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"])))
    assert await expire_registration_holds(db.db) >= 1
    assert (await _status(event_id, noah["id"]))[0] == "expired"


async def test_stale_sweep_skips_a_fresh_hold(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], "stale")
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    async with tx() as t:
        locked = await lock_registration(t, reg["id"])
        assert await _settle_due_reg(t, locked["reg"], []) == "skipped"
    assert (await _status(event_id, noah["id"]))[0] == "held"


async def test_restore_refused_after_start_moved_earlier(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"]], "mv")
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    look = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/move-preview",
        headers=alex,
        json={"wish": {"date": world.in_days(2), "startTime": "09:00", "endTime": "12:00"}},
    )
    assert look.status_code == 200, look.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/move-requests",
        headers=keyed(alex),
        json={"wish": {"date": world.in_days(2), "startTime": "09:00", "endTime": "12:00"}, "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(phone),
        json={"version": seen["version"], "answers": [{"playerId": noah["id"], "choice": "yes"}]},
    )
    assert done.json()["card"]["state"] == "applied", done.text[:400]
    business_at(_iso(datetime.now() + timedelta(days=3)))
    assert (await api.post(f"/v1/registrations/{reg['id']}/release-checkout", headers=keyed(phone), json={})).is_success
    assert (await _status(event_id, noah["id"]))[0] == "expired"
    [dave] = await db.db.query("SELECT guardian_user_id AS id FROM players WHERE id = $1", [noah["id"]])
    assert await _done_outcome(dave["id"], f"event_invite:{reg['id']}") == "This invite expired"


@pytest.mark.parametrize("after", ["expired", "restored", "lapsed"])
async def test_late_order_success_signs_up_nobody(api: httpx.AsyncClient, database: db.Db, after: str) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    await _invite(api, alex, event_id, option_id, leo["id"])
    await _claim_card(api, phone, event_id, option_id, [noah["id"], leo["id"]], f"late-{after}")
    regs = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    if after == "restored":
        assert (await api.post(f"/v1/registrations/{regs[0]['id']}/release-checkout", headers=keyed(phone), json={})).is_success
    else:
        business_at(_iso(datetime.now() + timedelta(days=9)))
        if after == "expired":
            assert await expire_registration_holds(db.db) >= 2
    payments = [
        dict(r)
        for r in await db.db.query(
            'SELECT id, registration_id AS "registrationId", amount_cents AS "amountCents",'
            ' processing_fee_cents AS "processingFeeCents", payer_user_id AS "payerUserId" FROM payments WHERE registration_id = ANY($1)',
            [[r["id"] for r in regs]],
        )
    ]
    assert payments
    [teacher] = await db.db.query("SELECT creator_provider_id AS id FROM events WHERE id = $1", [event_id])
    before = await db.db.query("SELECT player_id, status FROM clients WHERE provider_id = $1 AND player_id = ANY($2)", [teacher["id"], [noah["id"], leo["id"]]])
    async with tx() as t:
        await on_registration_order_paid(t, payments)
    for reg in regs:
        [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg["id"]])
        assert row["status"] == ("invited" if after == "restored" else "expired")
    students = await db.db.query(
        "SELECT player_id, status FROM clients WHERE provider_id = $1 AND player_id = ANY($2)", [teacher["id"], [noah["id"], leo["id"]]]
    )
    assert [dict(s) for s in students] == [dict(s) for s in before]
    told = await db.db.query(
        "SELECT id FROM notifications WHERE kind IN ('event.registered', 'event.signup') AND (link LIKE $1 OR link LIKE $2 OR link LIKE $3)",
        [f"/r/{regs[0]['id']}%", f"/r/{regs[1]['id']}%", f"/events/{event_id}%"],
    )
    assert told == []
