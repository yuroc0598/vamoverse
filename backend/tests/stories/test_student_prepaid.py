import json
from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.shared.time_display import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict]:
    teacher, thead = await people.coach(name)
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [teacher["providerId"]])
    return teacher, thead


async def _client(api: httpx.AsyncClient, thead: dict, name: str = "Maya Chen") -> dict:
    who, _ = await people.player(name)
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(who)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]
    return who


async def _sold(database: db.Db, coach: dict, holder_id: str, kinds: list, duration: int | None, **opts: object) -> str:
    total = opts.get("total", 10)
    used = opts.get("used", 0)
    status = opts.get("status", "active")
    expires = opts.get("expires")
    created = opts.get("created")
    package_id = f"pkg_{uuid4().hex[:12]}"
    purchase_id = f"pkp_{uuid4().hex[:12]}"
    await database.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active)"
        " VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5, true)",
        [package_id, coach["providerId"], total, kinds, duration],
    )
    await database.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status,"
        " expires_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, now()))",
        [purchase_id, package_id, coach["providerId"], holder_id, kinds, total, duration, used, status, expires, created],
    )
    if opts.get("hide"):
        await database.query(
            "UPDATE packages SET active = false, kinds = ARRAY['hitting']::text[], duration_minutes = 30, credits = 99 WHERE id = $1", [package_id]
        )
    return purchase_id


async def _player_id(database: db.Db, user_id: str) -> str:
    [row] = await database.query("SELECT id FROM players WHERE user_id = $1", [user_id])
    return row["id"]


async def _prepaid(api: httpx.AsyncClient, thead: dict, player_id: str) -> httpx.Response:
    return await api.get(f"/v1/coach/clients/{player_id}", headers=thead, timeout=120.0)


async def test_null_when_nothing_usable(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    maya = await _client(api, thead)
    assert (await _prepaid(api, thead, await _player_id(database, maya["userId"]))).json()["prepaid"] is None
    await _sold(database, teacher, maya["userId"], ["private"], 60, total=4, used=4)
    await _sold(database, teacher, maya["userId"], ["private"], 60, expires=(world.now_utc() - timedelta(days=1)).isoformat())
    await _sold(database, teacher, maya["userId"], ["private"], 60, status="pending")
    await _sold(database, teacher, maya["userId"], ["private"], 60, status="refunded")
    await _sold(database, teacher, maya["userId"], ["private"], 60, status="canceled")
    assert (await _prepaid(api, thead, await _player_id(database, maya["userId"]))).json()["prepaid"] is None


async def test_pack_semantics(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    maya = await _client(api, thead)
    exp = world.now_utc() + timedelta(days=30)
    exp_iso = exp.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    exp_use_by = "Use by " + format_date_time(exp, "America/Los_Angeles", {"weekday": None, "hour": None, "minute": None, "year": "numeric"})
    private = await _sold(database, teacher, maya["userId"], ["private"], 60, total=10, used=4, expires=exp_iso)
    group = await _sold(database, teacher, maya["userId"], ["semi_private", "group"], None, total=5, used=0)
    mixed = await _sold(database, teacher, maya["userId"], ["private", "group", "hitting"], 45, total=3, used=1)
    hitting = await _sold(database, teacher, maya["userId"], ["hitting"], 90, total=2, used=1)
    prepaid = (await _prepaid(api, thead, await _player_id(database, maya["userId"]))).json()["prepaid"]
    assert prepaid["title"] == "Prepaid"
    by_id = {r["id"]: r for r in prepaid["rows"]}
    assert {k: by_id[private][k] for k in ("label", "kinds", "durationMinutes", "left", "of", "text", "useByText")} == {
        "label": "Private lessons · 60 min",
        "kinds": ["private"],
        "durationMinutes": 60,
        "left": 6,
        "of": 10,
        "text": "6 of 10 left",
        "useByText": exp_use_by,
    }
    assert by_id[private]["expiresAt"] == exp_iso
    assert {k: by_id[group][k] for k in ("label", "durationMinutes", "left", "of", "text", "useByText", "expiresAt")} == {
        "label": "Group lessons",
        "durationMinutes": None,
        "left": 5,
        "of": 5,
        "text": "5 of 5 left",
        "useByText": None,
        "expiresAt": None,
    }
    assert (by_id[mixed]["label"], by_id[mixed]["left"], by_id[mixed]["of"]) == ("Private lessons, group lessons, paid hitting · 45 min", 2, 3)
    assert (by_id[hitting]["label"], by_id[hitting]["left"], by_id[hitting]["of"]) == ("Paid hitting · 90 min", 1, 2)


async def test_orders_by_spend(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    maya = await _client(api, thead)
    later = await _sold(database, teacher, maya["userId"], ["private"], 60, expires=(world.now_utc() + timedelta(days=40)).isoformat())
    never = await _sold(database, teacher, maya["userId"], ["group"], None, created=(world.now_utc() - timedelta(days=5)).isoformat())
    soon = await _sold(database, teacher, maya["userId"], ["hitting"], 60, expires=(world.now_utc() + timedelta(days=3)).isoformat())
    newer = await _sold(database, teacher, maya["userId"], ["group"], None)
    prepaid = (await _prepaid(api, thead, await _player_id(database, maya["userId"]))).json()["prepaid"]
    assert [r["id"] for r in prepaid["rows"]] == [soon, later, never, newer]


async def test_uses_snapshot_not_later_edits(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    maya = await _client(api, thead)
    bought = await _sold(database, teacher, maya["userId"], ["group"], None, total=7, used=2, hide=True)
    [row] = (await _prepaid(api, thead, await _player_id(database, maya["userId"]))).json()["prepaid"]["rows"]
    assert (row["id"], row["label"], row["durationMinutes"], row["left"], row["of"]) == (bought, "Group lessons", None, 5, 7)


async def test_only_own_sales_no_owner_ids(api: httpx.AsyncClient, database: db.Db) -> None:

    alex, ahead = await _coach(api, "Alex Rivera")
    sam, _ = await _coach(api, "Sam Okafor")
    maya = await _client(api, ahead)
    page = await api.get("/v1/coach/invite-page", headers=keyed(await on_the_phone(sam)), timeout=120.0)
    other_code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post(
        "/v1/me/coaches", headers={**keyed(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"code": other_code}, timeout=120.0
    )
    assert joined.status_code == 201, joined.text[:300]
    other = await _client(api, ahead, "Jordan Kim")
    mine = await _sold(database, alex, maya["userId"], ["private"], 60)
    await _sold(database, sam, maya["userId"], ["group"], None, total=20)
    await _sold(database, alex, other["userId"], ["private"], 60, total=30)
    alex_page = (await _prepaid(api, ahead, await _player_id(database, maya["userId"]))).json()["prepaid"]
    assert [r["id"] for r in alex_page["rows"]] == [mine]
    sam_headers = keyed(await on_the_phone(sam))
    sam_page = (await _prepaid(api, sam_headers, await _player_id(database, maya["userId"]))).json()["prepaid"]
    assert [(r["of"], r["label"]) for r in sam_page["rows"]] == [(20, "Group lessons")]
    text = json.dumps(alex_page)
    for leaked in (maya["userId"], other["userId"], sam["userId"], "ownerUserId"):
        assert leaked not in text
    [first] = (await _prepaid(api, ahead, await _player_id(database, other["userId"]))).json()["prepaid"]["rows"]
    assert first["of"] == 30


async def test_child_sees_guardian_pool(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await _coach(api)
    dave, _ = await people.player("Dave Kim")
    leo = await junior(dave, "Leo Kim", 2015)
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": code, "playerId": leo["id"]},
        timeout=120.0,
    )
    assert joined.status_code == 201, joined.text[:300]
    mia = await junior(dave, "Mia Kim", 2014)
    await database.query("UPDATE players SET tier = 'red_ball' WHERE id = $1", [mia["id"]])
    joined_mia = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": code, "playerId": mia["id"]},
        timeout=120.0,
    )
    assert joined_mia.status_code == 201, joined_mia.text[:300]
    stranger, _ = await people.player("Stranger Chen")
    pool = await _sold(database, teacher, dave["userId"], ["private"], 60, total=6, used=1)
    await _sold(database, teacher, stranger["userId"], ["private"], 60, total=40)
    for_leo = (await _prepaid(api, thead, leo["id"])).json()["prepaid"]
    assert [(r["id"], r["left"], r["of"], r["text"]) for r in for_leo["rows"]] == [(pool, 5, 6, "5 of 6 left")]
    for_mia = (await _prepaid(api, thead, mia["id"])).json()["prepaid"]
    assert [r["id"] for r in for_mia["rows"]] == [pool]
    text = json.dumps(for_leo)
    for leaked in ("Mia", "Kim", dave["userId"], stranger["userId"], "ownerUserId"):
        assert leaked not in text


async def test_removed_child_empty_outsider_404(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await _coach(api)
    dave, _ = await people.player("Dave Kim")
    leo = await junior(dave, "Leo Kim", 2015)
    page = await api.get("/v1/coach/invite-page", headers=thead, timeout=120.0)
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"code": code, "playerId": leo["id"]},
        timeout=120.0,
    )
    assert joined.status_code == 201, joined.text[:300]
    await _sold(database, teacher, dave["userId"], ["private"], 60)
    assert (await _prepaid(api, thead, leo["id"])).json()["prepaid"] is not None
    await database.query("UPDATE players SET removed_at = now() WHERE id = $1", [leo["id"]])
    assert (await _prepaid(api, thead, leo["id"])).json()["prepaid"] is None
    await database.query("UPDATE players SET removed_at = NULL WHERE id = $1", [leo["id"]])
    _, ohead = await _coach(api, "Outsider Chen")
    denied = await _prepaid(api, ohead, leo["id"])
    assert denied.status_code == 404, denied.text[:200]
