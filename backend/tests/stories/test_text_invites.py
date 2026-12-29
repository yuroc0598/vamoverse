import re

import httpx
import pytest

from app.core import db as _db
from app.domains.connections.service.connections import _ordered
from app.domains.notifications.service import dispatcher as text_dispatcher
from app.domains.notifications.service.dispatcher import deliver_invite_texts
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


def _number(n: int) -> str:
    return f"+1415555{1000 + n:04}"


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera"):
    teacher = await world.coach(name)
    return teacher, await on_the_phone(teacher)


async def _text(api: httpx.AsyncClient, coach, people: list) -> dict:
    made = await api.post("/v1/coach/text-invites", headers=keyed(coach), json={"people": people})
    assert made.status_code in (200, 201), made.text[:300]
    return made.json()


async def _pending(api: httpx.AsyncClient, coach) -> list:
    page = await api.get("/v1/coach/invite-page", headers=coach)
    assert page.status_code == 200, page.text[:300]
    return [[p["name"], p["phone"]] for p in page.json()["pending"]]


async def _verify_mobile(user_id: str, phone: str) -> None:
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [user_id, phone])


async def test_text_invite_joins_and_connects(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    teacher, coach = await _coach(api)
    done = await _text(api, coach, [{"name": "Jo Park", "phone": "(415) 555-0142"}])
    assert done == {"invited": 1, "texted": 1, "message": "Invite sent by text."}
    assert len(calls) == 1
    assert calls[0][0] == "+14155550142"
    assert calls[0][1].startswith("Hi Jo, it’s Alex Rivera. Join me on Vamoverse with this number: http")
    assert "?invite=" in calls[0][1]
    assert await _pending(api, coach) == [["Jo Park", "+14155550142"]]
    jo = await world.player("Jo Park")
    await _verify_mobile(jo["userId"], "+14155550142")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=keyed(await on_the_phone(jo)), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    assert await _pending(api, coach) == []
    a, b = _ordered(jo["userId"], teacher["userId"])
    [row] = await _db.db.query("SELECT source FROM connections WHERE user_a = $1 AND user_b = $2", [a, b])
    assert row["source"] == "invite"


async def test_text_invite_answers_the_same_for_everyone(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    teacher, coach = await _coach(api)
    maya = await world.player("Maya Chen")
    await _verify_mobile(maya["userId"], _number(1))
    dana = await world.player("Dana Cruz")
    await _verify_mobile(dana["userId"], _number(2))
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], teacher["userId"]])
    answers = []
    for name, phone in [["Nobody", _number(3)], ["Maya", _number(1)], ["Dana", _number(2)], ["Nobody", _number(3)]]:
        answers.append(await _text(api, coach, [{"name": name, "phone": phone}]))
    assert len({str(a) for a in answers}) == 1
    assert await deliver_invite_texts(_db.db, 500) >= 0
    assert [c[0] for c in calls] == [_number(3)]
    [maya_notes] = await _db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'", [maya["userId"]])
    assert maya_notes["n"] == 1
    [dana_notes] = await _db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'invite.connect'", [dana["userId"]])
    assert dana_notes["n"] == 0
    assert sorted(p[1] for p in await _pending(api, coach)) == sorted([_number(1), _number(2), _number(3)])
    page = (await api.get("/v1/coach/invite-page", headers=coach)).text
    assert "Maya Chen" not in page
    assert "Dana Cruz" not in page


async def test_text_invite_daily_cap_and_bad_numbers(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    _, coach = await _coach(api)
    people = lambda start: [{"name": f"Person {start + i}", "phone": _number(start + i)} for i in range(6)]  # noqa: E731
    await _text(api, coach, people(10))
    second = await _text(api, coach, people(20))
    assert second == {
        "invited": 6,
        "texted": 4,
        "message": "4 sent by text. The rest are under Not joined yet; you can text them tomorrow.",
    }
    assert await deliver_invite_texts(_db.db, 500) >= 0
    assert len(calls) == 10
    assert len(await _pending(api, coach)) == 12
    too_many = await api.post("/v1/coach/text-invites", headers=keyed(coach), json={"people": [{"name": f"P{i}", "phone": _number(40 + i)} for i in range(11)]})
    assert too_many.status_code == 422, too_many.text[:300]
    assert too_many.json()["error"]["message"] == "Send at most 10."
    bad = await api.post("/v1/coach/text-invites", headers=keyed(coach), json={"people": [{"name": "Jo", "phone": "555-01"}]})
    assert bad.status_code == 422, bad.text[:300]
    assert bad.json()["error"]["message"] == "Check the number for Jo."
    assert refusal(bad) == (422, "invalid_input", "invalid_phone"), bad.text[:300]
    civilian = await world.player("Maya")
    denied = await api.post("/v1/coach/text-invites", headers=keyed(await on_the_phone(civilian)), json={"people": [{"name": "Jo", "phone": _number(42)}]})
    assert denied.status_code == 403, denied.text[:300]


async def test_failed_text_retries_then_frees_the_number(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def failing_send(to: str, body: str) -> bool:
        calls.append((to, body))
        raise RuntimeError("carrier down")

    monkeypatch.setattr(text_dispatcher, "send_sms", failing_send)
    _, coach = await _coach(api)
    await _text(api, coach, [{"name": "Jo Park", "phone": "+14155550142"}])
    for _ in range(4):
        await _db.db.query("UPDATE invite_text_queue SET next_attempt_at = now()")
        await deliver_invite_texts(_db.db, 500)
    assert len(calls) == 5
    assert await _db.db.query("SELECT 1 AS y FROM invite_text_queue") == []
    assert await _db.db.query("SELECT 1 AS y FROM invite_texts") == []


async def test_text_invite_keeps_odd_names_out_of_the_sms(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list = []

    async def fake_send(to: str, body: str) -> bool:
        calls.append((to, body))
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    teacher, coach = await _coach(api)
    names = ["bit.ly/x9 Smith", "Jo123", "O’Brien-Lee Smith", "Maximiliananananananana Long", "https://evil.example"]
    await _text(api, coach, [{"name": name, "phone": _number(60 + i)} for i, name in enumerate(names)])
    assert await deliver_invite_texts(_db.db, 500) >= 0
    by_phone = dict(calls)
    assert [by_phone[_number(60 + i)].split(", it’s")[0] for i in range(5)] == ["Hi", "Hi", "Hi O’Brien-Lee", "Hi Maximilianananananan", "Hi"]

    for _, body in calls:
        assert re.findall(r"https?://|bit\.ly|evil", body) == ["http://"]
    await _db.db.query("UPDATE users SET display_name = 'Alex www.evil.com' WHERE id = $1", [teacher["userId"]])
    calls.clear()
    await _text(api, coach, [{"name": "Jo Park", "phone": "+14155550142"}])
    assert await deliver_invite_texts(_db.db, 500) >= 0
    assert calls[0][1].startswith("Hi Jo, it’s Alex. Join me on Vamoverse with this number: http://")


async def test_daily_cap_counts_the_same_regardless_of_owner(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_send(to: str, body: str) -> bool:
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)

    async def run(mixed: bool) -> list:
        teacher, coach = await _coach(api, f"Coach {'Mixed' if mixed else 'Plain'}")
        people = [{"name": f"Person {i}", "phone": _number(i)} for i in range(10)]
        if mixed:
            maya = await world.player("Maya Chen")
            await _verify_mobile(maya["userId"], _number(0))
            dana = await world.player("Dana Cruz")
            await _verify_mobile(dana["userId"], _number(1))
            await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [dana["userId"], teacher["userId"]])
        await _text(api, coach, [{"name": "Maya", "phone": _number(0)}])
        first = await _text(api, coach, people[1:10])
        second = await _text(api, coach, [{"name": "Late", "phone": _number(20)}, {"name": "Later", "phone": _number(21)}])
        return [first, second]

    plain = await run(False)
    assert plain == [
        {"invited": 9, "texted": 9, "message": "Invites sent by text."},
        {"invited": 2, "texted": 0, "message": "You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow."},
    ]
    assert await run(True) == plain


async def test_reinvite_next_day_answers_the_same_for_all_kinds(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_send(to: str, body: str) -> bool:
        return True

    monkeypatch.setattr(text_dispatcher, "send_sms", fake_send)
    x = _number(50)
    owner = await world.player("Xena Owner")
    await _verify_mobile(owner["userId"], x)

    async def run(kind: str) -> list:
        teacher, coach = await _coach(api, f"Coach {kind.title()}")
        if kind == "blocked":
            await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [owner["userId"], teacher["userId"]])
        if kind == "held":
            await _db.db.query(
                "INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 3) ON CONFLICT (key) DO UPDATE SET count = 3, window_start = now()",
                [f"invite-text:number:{x}"],
            )
        day1 = await _text(api, coach, [{"name": "Xena", "phone": x}])
        await _db.db.query("UPDATE rate_limits SET window_start = now() - interval '25 hours'")
        await deliver_invite_texts(_db.db, 500)
        await _text(api, coach, [{"name": f"Person {i}", "phone": _number(i)} for i in range(9)])
        again = await _text(api, coach, [{"name": "Xena", "phone": x}])
        capped = await _text(api, coach, [{"name": "Xena", "phone": x}])
        return [day1, again, capped]

    plain = await run("plain")
    assert plain == [
        {"invited": 1, "texted": 1, "message": "Invite sent by text."},
        {"invited": 1, "texted": 1, "message": "Invite sent by text."},
        {"invited": 1, "texted": 0, "message": "You’ve sent today’s invite texts. They’re under Not joined yet; you can text them tomorrow."},
    ]
    for kind in ("held", "blocked", "account"):
        assert await run(kind) == plain
