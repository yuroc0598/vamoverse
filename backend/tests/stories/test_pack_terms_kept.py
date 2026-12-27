import re

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed

KEPT = {"name": "Eight privates", "credits": 8, "priceCents": 50000, "validDays": 90, "durationMinutes": 60, "kinds": ["private"]}
SAID = {"venmo": "by Venmo", "zelle": "by Zelle", "cash": "in cash"}


class Shop:
    def __init__(self, api: httpx.AsyncClient, teacher: dict, family: dict, coach_headers: dict, family_headers: dict, pack_id: str) -> None:
        self.api, self.teacher, self.family = api, teacher, family
        self.coach_headers, self.family_headers, self.pack_id = coach_headers, family_headers, pack_id

    async def buy(self, method: str, status: int = 201) -> httpx.Response:
        answer = await self.api.post(f"/v1/packages/{self.pack_id}/purchases", headers=keyed(self.family_headers), json={"method": method})
        assert answer.status_code == status, answer.text[:300]
        return answer

    async def edit(self, **changes: object) -> None:
        answer = await self.api.patch(f"/v1/coach/packages/{self.pack_id}", headers=self.coach_headers, json=changes)
        assert answer.status_code == 200, answer.text[:300]

    async def got_it(self, purchase_id: str) -> dict:
        answer = await self.api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers=keyed(self.coach_headers), json={})
        assert answer.status_code == 200, answer.text[:300]
        return answer.json()["purchase"]

    async def ledger(self, headers: dict) -> dict:
        answer = await self.api.get("/v1/money/ledger", headers=headers)
        assert answer.status_code == 200, answer.text[:300]
        return answer.json()

    async def row(self, headers: dict, purchase_id: str) -> dict:
        found = [r for m in (await self.ledger(headers))["completed"] for r in m["rows"] if r["ref"] == purchase_id]
        assert len(found) == 1, found
        return found[0]

    async def month(self) -> tuple[dict, str]:
        path = f"/v1/coach/money/months/{world.in_days(0)[:7]}"
        report = await self.api.get(path, headers=self.coach_headers)
        file = await self.api.get(f"{path}/csv", headers=self.coach_headers)
        assert (report.status_code, file.status_code) == (200, 200), report.text[:300] + file.text[:300]
        return report.json(), file.json()["csv"]


async def _shop(api: httpx.AsyncClient, **pack: object) -> Shop:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_terms',"
        " venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    family = await world.player("Maya Chen")
    coach_headers = await on_the_phone(teacher)
    made = await api.post("/v1/coach/packages", headers=keyed(coach_headers), json={**KEPT, **pack})
    assert made.status_code == 201, made.text[:300]
    return Shop(api, teacher, family, coach_headers, await on_the_phone(family), made.json()["id"])


async def _purchase(purchase_id: str) -> dict:
    [row] = await db.db.query("SELECT * FROM package_purchases WHERE id = $1", [purchase_id])
    return row


async def _days_left(purchase_id: str) -> int | None:
    [row] = await db.db.query("SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM package_purchases WHERE id = $1", [purchase_id])
    return row["days"]


@pytest.mark.parametrize("moment", ["while it waits", "after Got it"])
@pytest.mark.parametrize("price", [60000, 40000])
@pytest.mark.parametrize("method", ["venmo", "zelle", "cash"])
async def test_an_edit_never_changes_what_was_paid(api: httpx.AsyncClient, database: db.Db, method: str, price: int, moment: str) -> None:
    shop = await _shop(api)
    purchase_id = (await shop.buy(method)).json()["purchase"]["id"]
    if moment == "while it waits":
        await shop.edit(name="Ten privates", priceCents=price)
    for headers, cents, side in ((shop.coach_headers, 50000, "receive"), (shop.family_headers, -50000, "pay")):
        [waiting] = [r for r in (await shop.ledger(headers))["pending"] if r["ref"] == purchase_id]
        assert (waiting["side"], waiting["amountCents"], waiting["title"]) == (side, cents, "Eight privates")
        if side == "receive":
            [ask] = [a for a in waiting["actions"] if a["key"] == "gotIt"]
            assert ask["confirm"] == f"Received $500 from Maya {SAID[method]} for Eight privates?"
    [mine] = (await api.get("/v1/package-purchases", headers=shop.family_headers)).json()["items"]
    assert (mine["name"], mine["priceCents"]) == ("Eight privates", 50000)

    confirmed = await shop.got_it(purchase_id)
    assert (confirmed["name"], confirmed["priceCents"], confirmed["status"]) == ("Eight privates", 50000, "active")
    if moment == "after Got it":
        await shop.edit(name="Ten privates", priceCents=price)

    received, paid = await shop.row(shop.coach_headers, purchase_id), await shop.row(shop.family_headers, purchase_id)
    assert (received["amountCents"], received["amountText"], received["title"]) == (50000, "+$500", "Eight privates")
    assert (paid["amountCents"], paid["amountText"], paid["title"]) == (-50000, "−$500", "Eight privates")
    report, file = await shop.month()
    assert (report["collectedCents"], report["netCents"], report["paidOutsideCents"], report["paidOutsideCount"]) == (50000, 50000, 50000, 1)
    assert [(r["description"], r["amountCents"]) for r in report["rows"]] == [("Eight privates", 50000)]
    assert "Eight privates" in file and "500.00" in file and "Ten privates" not in file and f"{price / 100:.2f}" not in file

    said = await database.query("SELECT body FROM messages WHERE event_key = $1 ORDER BY audience", [f"payment_received:{purchase_id}:confirmed"])
    assert [r["body"] for r in said] == ["You got $500 from Maya for Eight privates (8 lessons).", "Alex got your $500 for Eight privates (8 lessons)."]
    [notice] = await database.query("SELECT title, body FROM notifications WHERE dedupe_key = $1", [f"pack.got:{purchase_id}"])
    assert (notice["title"], notice["body"]) == ("Pack confirmed: Eight privates", "Alex confirmed your Eight privates — 8 lessons unlocked.")
    [owned] = (await api.get("/v1/credits", headers=shop.family_headers)).json()["items"]
    assert (owned["name"], owned["creditsTotal"]) == ("Eight privates", 8)
    offer = (await api.get(f"/v1/packages/{shop.pack_id}/quote", headers=shop.family_headers)).json()["package"]
    assert (offer["name"], offer["priceCents"]) == ("Ten privates", price)


async def test_the_next_buyer_pays_the_new_price(api: httpx.AsyncClient, database: db.Db) -> None:
    shop = await _shop(api)
    first = (await shop.buy("venmo")).json()["purchase"]["id"]
    await shop.got_it(first)
    await shop.edit(priceCents=60000, validDays=30)
    second = (await shop.buy("venmo")).json()["purchase"]["id"]
    await shop.got_it(second)
    assert [(await shop.row(shop.coach_headers, p))["amountCents"] for p in (first, second)] == [50000, 60000]
    assert [await _days_left(p) for p in (first, second)] == [90, 30]
    report, _ = await shop.month()
    assert (report["collectedCents"], report["paidOutsideCount"]) == (110000, 2)


@pytest.mark.parametrize("bought,edited,days", [(90, 7, 90), (None, 7, None), (7, 90, 7), (7, None, 7)])
async def test_the_days_agreed_count_from_got_it(api: httpx.AsyncClient, database: db.Db, bought: int | None, edited: int | None, days: int | None) -> None:
    shop = await _shop(api, validDays=bought)
    purchase_id = (await shop.buy("venmo")).json()["purchase"]["id"]
    await database.query("UPDATE package_purchases SET created_at = created_at - interval '3 days' WHERE id = $1", [purchase_id])
    await shop.edit(validDays=edited)
    await shop.got_it(purchase_id)
    assert await _days_left(purchase_id) == days
    await shop.edit(validDays=30)
    assert await _days_left(purchase_id) == days

    lesson = await world.lesson(
        shop.teacher, kind="private", title="Private", audience="adults", capacity=1, priceCents=6000, methods=["cash"], acceptsCredits=True, durationMinutes=60
    )
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await database.query("UPDATE package_purchases SET expires_at = expires_at - interval '10 days' WHERE id = $1", [purchase_id])
    [mine] = (await api.get("/v1/players", headers=shop.family_headers)).json()["items"]
    used = await api.post("/v1/bookings", headers=keyed(shop.family_headers), json={"sessionId": session["id"], "playerIds": [mine["id"]], "useCredit": True})
    if days == 7:
        assert refusal(used) == (409, "conflict", "prepaid_unavailable")
        assert (await _purchase(purchase_id))["credits_used"] == 0
    else:
        assert used.status_code == 201, used.text[:300]
        assert (await _purchase(purchase_id))["credits_used"] == 1


@pytest.mark.parametrize("gone", ["hidden", "deleted"])
async def test_a_pack_off_sale_still_gets_its_got_it(api: httpx.AsyncClient, database: db.Db, gone: str) -> None:
    shop = await _shop(api)
    purchase_id = (await shop.buy("cash")).json()["purchase"]["id"]
    await shop.edit(priceCents=60000, active=False)
    if gone == "deleted":
        removed = await api.delete(f"/v1/coach/packages/{shop.pack_id}", headers=keyed(shop.coach_headers))
        assert removed.status_code == 204, removed.text[:300]
    await shop.got_it(purchase_id)
    assert (await shop.row(shop.family_headers, purchase_id))["amountCents"] == -50000
    assert await _days_left(purchase_id) == 90


async def test_a_pack_that_never_arrived_names_the_agreed_sum(api: httpx.AsyncClient, database: db.Db) -> None:
    shop = await _shop(api)
    purchase_id = (await shop.buy("zelle")).json()["purchase"]["id"]
    await shop.edit(name="Ten privates", priceCents=60000)
    denied = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-not-received", headers=keyed(shop.coach_headers), json={})
    assert (denied.status_code, denied.json()["purchase"]["priceCents"]) == (200, 50000)
    [notice] = await database.query("SELECT title, body FROM notifications WHERE dedupe_key = $1", [f"pack.not:{purchase_id}"])
    assert notice["title"] == "Pack purchase canceled: Eight privates"
    assert notice["body"].startswith("Alex says your $500 never arrived")
    report, _ = await shop.month()
    assert (report["collectedCents"], report["rows"]) == (0, [])


def _page(answer: httpx.Response) -> str:
    return re.search(r"id=(pay_[0-9a-f]+)", answer.json()["checkoutUrl"]).group(1)


async def test_a_card_payment_keeps_its_sum_name_and_days(api: httpx.AsyncClient, database: db.Db) -> None:
    shop = await _shop(api)
    bought = await shop.buy("card")
    purchase_id = bought.json()["purchase"]["id"]
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": _page(bought)})
    assert (await _purchase(purchase_id))["status"] == "active"
    await shop.edit(name="Ten privates", priceCents=60000, validDays=7)
    assert await _days_left(purchase_id) == 90
    [received] = [r for m in (await shop.ledger(shop.coach_headers))["completed"] for r in m["rows"]]
    [paid] = [r for m in (await shop.ledger(shop.family_headers))["completed"] for r in m["rows"]]
    assert (received["amountCents"], received["title"], paid["title"]) == (50000, "Eight privates", "Eight privates")
    report, file = await shop.month()
    assert (report["collectedCents"], report["paidOutsideCount"], report["rows"][0]["description"]) == (50000, 0, "Eight privates")
    assert "Ten privates" not in file


@pytest.mark.parametrize("change", [{"priceCents": 60000}, {"priceCents": 40000}, {"validDays": 7}, {"validDays": None}])
async def test_an_edit_under_an_open_card_page_charges_nothing(api: httpx.AsyncClient, database: db.Db, change: dict) -> None:
    shop = await _shop(api)
    bought = await shop.buy("card")
    await shop.edit(**change)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": _page(bought)})
    [payment] = await database.query("SELECT status, amount_cents, quote_outcome->>'ok' AS ok FROM payments WHERE id = $1", [_page(bought)])
    assert (payment["status"], payment["amount_cents"], payment["ok"]) == ("canceled", 50000, "false")
    assert (await _purchase(bought.json()["purchase"]["id"]))["status"] == "pending"
    assert (await api.get("/v1/credits", headers=shop.family_headers)).json()["items"] == []
    waiting = await api.get("/v1/package-purchases", headers=shop.family_headers)
    assert waiting.status_code == 200, waiting.text[:300]
    [stopped] = [p["paymentStopped"] for p in waiting.json()["items"]]
    assert stopped["lines"][-1] == "Nothing was charged." and len(stopped["lines"]) == 2
    again = await shop.buy("card")
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": _page(again)})
    settled = await database.query("SELECT amount_cents FROM payments WHERE status = 'succeeded'")
    assert [p["amount_cents"] for p in settled] == [change.get("priceCents", 50000)]
    [owned] = (await api.get("/v1/credits", headers=shop.family_headers)).json()["items"]
    assert owned["creditsTotal"] == 8
    assert await _days_left(again.json()["purchase"]["id"]) == change.get("validDays", 90)


@pytest.mark.parametrize("method", ["venmo", "zelle", "cash", "card"])
@pytest.mark.parametrize("change", [{"validDays": 7}, {"validDays": None}, {"credits": 4}, {"durationMinutes": 45}, {"kinds": ["private", "group"]}])
async def test_a_sheet_never_buys_terms_it_did_not_show(api: httpx.AsyncClient, database: db.Db, method: str, change: dict) -> None:
    shop = await _shop(api)

    async def shown() -> dict:
        return (await api.get(f"/v1/packages/{shop.pack_id}/quote", headers=shop.family_headers)).json()

    async def tap(quote: dict) -> httpx.Response:
        body = {"method": method, "seenCents": quote["package"]["priceCents"], "version": quote["version"]}
        return await api.post(f"/v1/packages/{shop.pack_id}/purchases", headers=keyed(shop.family_headers), json=body)

    before = await shown()
    await shop.edit(**change)
    refused = await tap(before)
    assert refusal(refused) == (409, "conflict", "amount_changed")
    assert refused.json()["error"]["message"] == "Eight privates has changed since you opened it. Nothing was bought."
    assert await database.query("SELECT id FROM package_purchases") == []
    after = await shown()
    assert after["version"] != before["version"]
    assert (await tap(after)).status_code == 201
    [row] = await database.query("SELECT credits_total, valid_days, duration_minutes, kinds FROM package_purchases")
    seen = after["package"]
    assert (row["credits_total"], row["valid_days"], row["duration_minutes"], sorted(row["kinds"])) == (
        seen["credits"],
        seen["validDays"],
        seen["durationMinutes"],
        sorted(seen["kinds"]),
    )


async def test_a_new_price_is_named_before_other_changes(api: httpx.AsyncClient, database: db.Db) -> None:
    shop = await _shop(api)
    quote = (await api.get(f"/v1/packages/{shop.pack_id}/quote", headers=shop.family_headers)).json()
    await shop.edit(priceCents=60000, validDays=7)
    body = {"method": "venmo", "seenCents": 50000, "version": quote["version"]}
    refused = await api.post(f"/v1/packages/{shop.pack_id}/purchases", headers=keyed(shop.family_headers), json=body)
    assert refused.json()["error"]["message"] == "Eight privates now costs $600, not $500. Nothing was bought."
    older = await api.post(f"/v1/packages/{shop.pack_id}/purchases", headers=keyed(shop.family_headers), json={"method": "venmo", "seenCents": 60000})
    assert older.status_code == 201, older.text[:300]
