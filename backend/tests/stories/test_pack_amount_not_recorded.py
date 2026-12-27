import httpx

from app.core import db
from app.migrate import MIGRATIONS
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _confirmed_before_the_upgrade(api: httpx.AsyncClient, coach: dict, family: dict, method: str, *, told: bool) -> str:
    made = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach),
        json={"name": "Eight privates", "credits": 8, "priceCents": 50000, "durationMinutes": 60, "kinds": ["private"]},
    )
    pack_id = made.json()["id"]
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers=keyed(family), json={"method": method})
    purchase_id = bought.json()["purchase"]["id"]
    confirmed = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers=keyed(coach), json={})
    assert confirmed.status_code == 200, confirmed.text[:300]
    await db.db.query(
        "UPDATE package_purchases SET name = NULL, price_cents = NULL, valid_days = NULL, terms_kept = false, confirmed_at = NULL WHERE id = $1", [purchase_id]
    )
    if not told:
        await db.db.query("DELETE FROM notifications WHERE dedupe_key IN ($1, $2)", [f"pack.sold:{purchase_id}", f"pack.got:{purchase_id}"])
    changed = await api.patch(f"/v1/coach/packages/{pack_id}", headers=coach, json={"priceCents": 60000})
    assert changed.status_code == 200, changed.text[:300]
    return purchase_id


async def _upgrade() -> None:
    await db.db.query((MIGRATIONS / "0266_pack_purchase_terms.sql").read_text())


async def test_money_says_when_an_old_amount_was_never_recorded(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    await database.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    coach, family = await on_the_phone(teacher), await on_the_phone(person)
    known = await _confirmed_before_the_upgrade(api, coach, family, "venmo", told=True)
    unknown = await _confirmed_before_the_upgrade(api, coach, family, "cash", told=False)
    await _upgrade()
    for headers, cents, text in ((coach, 50000, "+$500"), (family, -50000, "−$500")):
        ledger = (await api.get("/v1/money/ledger", headers=headers)).json()
        rows = {r["ref"]: r for m in ledger["completed"] for r in m["rows"]}
        assert (rows[known]["amountCents"], rows[known]["amountText"], rows[known]["forText"]) == (cents, text, None)
        assert (rows[unknown]["amountCents"], rows[unknown]["amountText"], rows[unknown]["forText"]) == (0, "Not recorded", "Not in the totals")
        assert (rows[unknown]["title"], rows[unknown]["lessonsLeft"]) == ("Eight privates", 8)
    month = f"/v1/coach/money/months/{world.in_days(0)[:7]}"
    report = (await api.get(month, headers=coach)).json()
    assert (report["collectedCents"], report["netCents"], report["paidOutsideCents"], report["paidOutsideCount"]) == (50000, 50000, 50000, 1)
    assert "1 paid by cash, Venmo or Zelle: $500 · 1 pack without a recorded amount, not in the totals" in report["monthText"]
    assert {r["amountCents"]: r["detail"] for r in report["rows"]} == {
        50000: "Marked paid · Venmo",
        0: "Marked paid · Cash · amount not recorded, not in the totals",
    }
    lines = (await api.get(f"{month}/csv", headers=coach)).json()["csv"].split("\r\n")
    [line] = [x for x in lines if "amount not recorded" in x]
    assert ",,0.00,0.00,," in line
    summary = (await api.get("/v1/coach/money/summary", headers=coach)).json()
    assert (summary["collectedCents"], summary["paidOutsideCents"]) == (50000, 50000)
