import httpx
import pytest

from app.api import deps, route
from tests import world
from tests.api.people import on_the_phone
from tests.operations import all_routes

QUEUE_NOTHING = {
    "addThreadMembers", "changePassword", "chooseConnectionCalendar", "claimCalendarGrant", "connectCalendarFeed", "createChatGroup",
    "disconnectCalendarConnection", "disconnectCalendarFeed", "provePassword", "removeThreadMember", "renameThread", "reportThreadGroup",
    "resendPhoneChangeCode", "sendDeleteCode", "sendPasswordCode", "setReadPosition", "startCalendarAuthorization", "startPhoneChange",
    "updateThreadDetails", "verifyDeleteCode", "verifyPasswordCode",
}  # fmt: skip


def test_the_calls_that_queue_no_notification_say_so() -> None:
    assert {name for name, found in all_routes().items() if deps.QUEUES_NOTHING in found.dependencies} == QUEUE_NOTHING


async def test_only_calls_that_change_something_start_a_delivery(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    started: list[str] = []

    async def deliver(_: object) -> None:
        started.append("deliver")

    monkeypatch.setattr(route, "deliver_pending", deliver)
    coach = {**await on_the_phone(await world.coach()), "Idempotency-Key": "first-wish"}
    for answer in (
        await api.get("/v1/coach/courts", headers=coach),
        await api.post("/v1/coach/clients/search", headers=coach, json={"q": "ana"}),
        await api.put("/v1/calendar/feeds/google", headers=coach),
        await api.post("/v1/coach/courts", headers=coach, json={}),
    ):
        assert answer.status_code in (200, 422), answer.text
    assert started == []
    assert (await api.post("/v1/coach/courts", headers=coach, json={"name": "Center"})).status_code == 201
    assert started == ["deliver"]
