import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

ME = "/v1/me"


def _money(page: dict) -> str | None:
    for group in page["groups"]:
        for row in group["rows"]:
            if row["key"] == "money":
                return row["detail"]
    raise AssertionError("no money row")


async def test_me_money_row_text(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await world.coach("Mona Money")
    player = await world.player("Pam Payer")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=6000, audience="adults", methods=["cash"])
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    placed = await world.booked(player, session["id"], method="cash")
    await database.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'failed', balance_due_cents = 6000 WHERE id = $1",
        [placed["booking"]["id"]],
    )
    assert _money((await api.get(ME, headers=await on_the_phone(player))).json()) == "$60 to pay"
    assert _money((await api.get(ME, headers=await on_the_phone(coach))).json()) == "$60 to receive"
    clean = await world.player("Zoe Zero")
    assert _money((await api.get(ME, headers=await on_the_phone(clean))).json()) is None
