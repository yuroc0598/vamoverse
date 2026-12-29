import httpx

from tests import world
from tests.stories import money, people


async def test_back_and_forth_moves_leave_the_newest_notice(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Alex Rivera")
    made = await world.lesson(
        teacher,
        kind="group",
        title="Clinic",
        capacity=4,
        priceCents=0,
        methods=[],
        startDate=world.in_days(2),
        startTime="18:00",
        repeatWeekdays=[world.api_weekday(world.in_days(2))],
        endDate=world.in_days(20),
    )
    maya = await world.player("Maya Chen")
    [session] = (await people.session_ids(made["offering"]["id"]))[:1]
    await people.book(api, maya, session)
    for at in ("19:00", "18:00", "19:00"):
        moved = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/move", headers=coach, json={"startTime": at})
        assert moved.status_code == 200, moved.text[:300]
    notes = await money.notes(maya["userId"], "session.moved")
    assert len(notes) >= 1
    assert "7 PM" in f"{notes[-1]['title']} {notes[-1]['body']}".replace("7PM", "7 PM")
