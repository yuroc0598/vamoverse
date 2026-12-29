import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import money, people


async def _fresh_coach() -> dict:
    teacher = await money.coach()
    await _db.db.query("UPDATE providers SET pay_setup_at = NULL WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _review(api: httpx.AsyncClient, teacher: dict) -> dict:
    seen = await api.get("/v1/coach/pay-methods", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


def _methods(review: dict) -> dict:
    return {m["method"]: m for m in review["methods"]}


async def _stamped(teacher: dict) -> bool:
    [row] = await _db.db.query("SELECT pay_setup_at IS NOT NULL AS s FROM providers WHERE id = $1", [teacher["providerId"]])
    return row["s"]


async def _steps(api: httpx.AsyncClient, teacher: dict) -> dict:
    seen = await api.get("/v1/coach/setup/steps", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_paid_hitter_uses_pay_methods_and_others_are_refused(api: httpx.AsyncClient) -> None:
    hitter = await world.hitter()
    saved = await api.patch("/v1/coach/pay-methods", headers=await on_the_phone(hitter), json={"venmoHandle": "sam-hits", "takesCash": True})
    assert saved.status_code == 200, saved.text[:200]
    assert _methods(await _review(api, hitter))["venmo"]["on"] is True
    assert _methods(await _review(api, hitter))["cash"]["on"] is True
    assert refusal(await api.get("/v1/coach/pay-methods", headers=await on_the_phone(await world.player("Maya Chen"))))[0] == 403
    assert (await api.get("/v1/coach/pay-methods")).status_code == 401


async def test_method_in_use_cannot_be_removed(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    coach = await on_the_phone(teacher)
    await money.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    removed = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": None})
    assert refusal(removed) == (409, "conflict", "method_in_use")
    assert _methods(await _review(api, teacher))["venmo"]["on"] is True


async def test_connected_card_takes_bookings_without_the_stamp(api: httpx.AsyncClient) -> None:
    teacher = await _fresh_coach()
    await people.connect_card(api, teacher)
    assert await _stamped(teacher) is False
    assert (await _review(api, teacher))["ready"] is False
    assert _methods(await _review(api, teacher))["card"]["on"] is True
    assert (await _steps(api, teacher))["canTakeBookings"] is True


async def test_only_turning_cash_on_stamps_the_setup(api: httpx.AsyncClient) -> None:
    teacher = await _fresh_coach()
    await people.connect_card(api, teacher)
    coach = await on_the_phone(teacher)
    empty = await api.patch("/v1/coach/pay-methods", headers=coach, json={})
    assert empty.status_code == 200, empty.text[:200]
    off = await api.patch("/v1/coach/pay-methods", headers=coach, json={"takesCash": False})
    assert off.status_code == 200, off.text[:200]
    assert _methods(await _review(api, teacher))["cash"]["on"] is False
    assert await _stamped(teacher) is False
    assert (await _review(api, teacher))["ready"] is False
    on = await api.patch("/v1/coach/pay-methods", headers=coach, json={"takesCash": True})
    assert on.status_code == 200, on.text[:200]
    assert await _stamped(teacher) is True
    assert (await _review(api, teacher))["ready"] is True


async def test_reading_pay_methods_never_stamps(api: httpx.AsyncClient) -> None:
    teacher = await _fresh_coach()
    await _review(api, teacher)
    await _review(api, teacher)
    assert await _stamped(teacher) is False


async def test_payer_pay_sheet_leaks_no_provider_secrets(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Maya Chen")
    [kid] = await people.kids(parent, ("Maya Kim",))
    batch = await money.lesson(teacher, kind="private", capacity=1, priceCents=9000, methods=["venmo", "cash"], audience="all", title="Clinic")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=await on_the_phone(parent))
    assert detail.status_code == 200, detail.text[:200]
    how = detail.json()["howToPay"]
    assert how["venmo"] is not None and how["cash"] is not None and how["zelle"] is None
    assert how["payeeName"] == "Alex Rivera"
    text = detail.text
    for forbidden in ("chargesEnabled", "payoutsEnabled", "takesCash", "stripe", "methodChoices", "paySetUp", "ready"):
        assert forbidden not in text
    assert "alex@example.com" not in text
    assert "Payouts" not in text
