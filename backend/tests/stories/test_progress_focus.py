import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, ended, player, started


async def focus_of_session(api: httpx.AsyncClient, headers: dict, session_id: str) -> dict:
    got = await api.get(f"/v1/coach/sessions/{session_id}", headers=headers)
    assert got.status_code == 200, got.text[:300]
    return got.json()["focus"]


async def test_usual_focus_shows_until_one_lesson_changes(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Drills", capacity=4, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    [first, second] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2", [group["offering"]["id"]])
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve", "forehand", "serve"]})
    assert saved.status_code == 200, saved.text[:300]
    assert saved.json()["offeringId"] == group["offering"]["id"]
    assert saved.json()["skills"] == ["forehand", "serve"]
    assert saved.json()["updatedLessons"] > 1
    offering = await api.get(f"/v1/coach/offerings/{group['offering']['id']}", headers=teacher_headers)
    assert offering.json()["usualFocus"] == {"skills": ["forehand", "serve"], "text": "Forehand, Serve", "canEdit": True}
    assert await focus_of_session(api, teacher_headers, second["id"]) == {"skills": ["forehand", "serve"], "text": "Forehand, Serve", "canEdit": True}
    one = await api.put(f"/v1/coach/sessions/{first['id']}/skills", headers=teacher_headers, json={"skills": ["footwork"]})
    assert one.json() == {"skills": ["footwork"], "text": "Footwork"}
    assert (await focus_of_session(api, teacher_headers, first["id"]))["skills"] == ["footwork"]
    view = await api.get(f"/v1/sessions/{first['id']}", headers=teacher_headers)
    assert view.json()["focus"] == {"skills": ["footwork"], "text": "Footwork"}
    view = await api.get(f"/v1/sessions/{second['id']}", headers=teacher_headers)
    assert view.json()["focus"]["skills"] == ["forehand", "serve"]


async def test_usual_focus_moves_only_untouched_upcoming(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Drills", capacity=4, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 3", [group["offering"]["id"]])
    past, edited, later = [r["id"] for r in rows]
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve"]})
    assert saved.status_code == 200, saved.text[:300]
    await started(past)
    one = await api.put(f"/v1/coach/sessions/{edited}/skills", headers=teacher_headers, json={"skills": ["volley"]})
    assert one.status_code == 200, one.text[:300]
    [upcoming] = await db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND starts_at > now()", [group["offering"]["id"]])
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["backhand"]})
    assert saved.json()["updatedLessons"] == upcoming["n"] - 1
    assert saved.json()["text"] == f"Saved. {upcoming['n'] - 1} upcoming lessons use it."
    assert (await focus_of_session(api, teacher_headers, past))["skills"] == ["serve"]
    assert (await focus_of_session(api, teacher_headers, edited))["skills"] == ["volley"]
    assert (await focus_of_session(api, teacher_headers, later))["skills"] == ["backhand"]
    cleared = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": []})
    assert cleared.status_code == 200, cleared.text[:300]
    assert await focus_of_session(api, teacher_headers, later) == {"skills": [], "text": None, "canEdit": True}


async def test_new_lesson_starts_with_usual_focus(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Drills", capacity=4, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    [first] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["strategy"]})
    assert saved.status_code == 200, saved.text[:300]
    await db.db.query(
        "INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents)"
        " SELECT 'ses_new', offering_id, provider_id, starts_at + interval '400 days',"
        " ends_at + interval '400 days', capacity, price_cents FROM sessions WHERE id = $1",
        [first["id"]],
    )
    assert (await focus_of_session(api, teacher_headers, "ses_new"))["skills"] == ["strategy"]


async def test_only_own_coach_sets_focus_skills_fixed(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    _, other_headers = await coach("Sam Okafor")
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    refused = await api.put(f"/v1/coach/sessions/{row['id']}/skills", headers=other_headers, json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    refused = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=other_headers, json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    bad = await api.put(f"/v1/coach/sessions/{row['id']}/skills", headers=teacher_headers, json={"skills": ["dropshot"]})
    assert bad.status_code == 422, bad.text[:200]


async def test_hitting_has_no_focus(api: httpx.AsyncClient, database: db.Db) -> None:
    sam, sam_headers = await coach("Sam Okafor")
    hitting = await api.patch("/v1/coach/settings", headers=keyed(sam_headers), json={"offersHitting": True, "offersCoaching": False})
    assert hitting.status_code == 200, hitting.text[:200]
    hit = await world.lesson(sam, kind="hitting", title="Hit", capacity=1)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [hit["offering"]["id"]])
    refused = await api.put(f"/v1/coach/offerings/{hit['offering']['id']}/skills", headers=sam_headers, json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "hitting_no_focus"
    refused = await api.put(f"/v1/coach/sessions/{row['id']}/skills", headers=sam_headers, json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "hitting_no_focus"
    assert (await api.get(f"/v1/coach/sessions/{row['id']}", headers=sam_headers)).json()["focus"] is None
    assert (await api.get(f"/v1/coach/offerings/{hit['offering']['id']}", headers=sam_headers)).json()["usualFocus"] is None
    maya, maya_headers = await player("Maya Chen")
    made = await book(api, maya, row["id"])
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=maya_headers)
    assert detail.json()["focus"] is None and detail.json()["tags"] is None
    refused = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(maya_headers), json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "hitting_no_focus"
    await db.db.query("INSERT INTO offering_focus (offering_id, skill) VALUES ($1, 'serve')", [hit["offering"]["id"]])
    await started(row["id"])
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [made["booking"]["id"]])
    progress = await api.get(f"/v1/players/{maya['playerId']}/progress", headers=maya_headers)
    assert [a["lessons"] for a in progress.json()["axes"] if a["skill"] == "serve"] == [0]


async def test_family_tags_lesson_coach_sees_not_changes(api: httpx.AsyncClient, database: db.Db) -> None:
    dave, dave_headers = await player("Dave Kim")
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={"displayName": "Mia Kim", "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Junior Clinic", audience="juniors", capacity=4)
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve"]})
    assert saved.status_code == 200, saved.text[:300]
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await book(api, dave, row["id"], playerIds=[kid.json()["id"]])
    tagged = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(dave_headers), json={"skills": ["mental", "backhand"]})
    assert tagged.json() == {"skills": ["backhand", "mental"], "text": "Backhand, Mental", "canEdit": True}
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=dave_headers)
    assert detail.json()["focus"] == {"skills": ["serve"], "text": "Serve"}
    assert detail.json()["tags"] == {"skills": ["backhand", "mental"], "text": "Backhand, Mental", "canEdit": True}
    coach_view = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=teacher_headers)
    assert coach_view.json()["tags"] == {"skills": ["backhand", "mental"], "text": "Backhand, Mental", "canEdit": False}
    refused = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(teacher_headers), json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "player_only"
    _, stranger_headers = await player("Stranger")
    refused = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(stranger_headers), json={"skills": ["serve"]})
    assert refused.status_code == 404, refused.text[:200]
    retagged = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(dave_headers), json={"skills": ["mental"]})
    assert retagged.status_code == 200, retagged.text[:300]
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=dave_headers)
    assert detail.json()["tags"]["skills"] == ["mental"]
    cleared = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(dave_headers), json={"skills": []})
    assert cleared.status_code == 200, cleared.text[:300]
    assert cleared.json() == {"skills": [], "text": None, "canEdit": True}


async def test_cancelled_booking_cannot_be_tagged(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    maya, maya_headers = await player("Maya Chen")
    made = await book(api, maya, row["id"])
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [made["booking"]["id"]])
    refused = await api.put(f"/v1/bookings/{made['booking']['id']}/skills", headers=keyed(maya_headers), json={"skills": ["serve"]})
    assert refused.json()["error"]["details"]["reason"] == "booking_closed"
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=maya_headers)
    assert detail.json()["tags"]["canEdit"] is False


async def lessons_of(api: httpx.AsyncClient, headers: dict, player_id: str) -> dict:
    progress = await api.get(f"/v1/players/{player_id}/progress", headers=headers)
    assert progress.status_code == 200, progress.text[:300]
    return {a["skill"]: a["lessons"] for a in progress.json()["axes"]}


async def test_lesson_counts_attended_and_ended_once(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Drills", capacity=4, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 4", [group["offering"]["id"]])
    a, b, c, d = [r["id"] for r in rows]
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve", "footwork"]})
    assert saved.status_code == 200, saved.text[:300]
    maya, maya_headers = await player("Maya Chen")
    sam, sam_headers = await player("Sam Lee")
    booked = {}
    for s in (a, b, c, d):
        booked[s] = (await book(api, maya, s))["booking"]["id"]
    sam_booking = (await book(api, sam, a))["booking"]["id"]
    tagged = await api.put(f"/v1/bookings/{booked[a]}/skills", headers=keyed(maya_headers), json={"skills": ["serve", "volley"]})
    assert tagged.status_code == 200, tagged.text[:300]
    tagged = await api.put(f"/v1/bookings/{sam_booking}/skills", headers=keyed(sam_headers), json={"skills": ["mental"]})
    assert tagged.status_code == 200, tagged.text[:300]
    tagged = await api.put(f"/v1/bookings/{booked[d]}/skills", headers=keyed(maya_headers), json={"skills": ["backhand"]})
    assert tagged.status_code == 200, tagged.text[:300]
    await ended(a)
    await ended(b)
    await ended(c)
    await db.db.query("UPDATE bookings SET status = 'attended' WHERE id = $1", [booked[a]])
    await db.db.query("UPDATE bookings SET status = 'no_show' WHERE id = $1", [booked[c]])
    assert await lessons_of(api, maya_headers, maya["playerId"]) == {
        "forehand": 0,
        "backhand": 0,
        "serve": 2,
        "return": 0,
        "volley": 1,
        "footwork": 2,
        "strategy": 0,
        "mental": 0,
    }
    assert await lessons_of(api, sam_headers, sam["playerId"]) == {
        "forehand": 0,
        "backhand": 0,
        "serve": 1,
        "return": 0,
        "volley": 0,
        "footwork": 1,
        "strategy": 0,
        "mental": 1,
    }
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [b])
    progress = await api.get(f"/v1/players/{maya['playerId']}/progress", headers=maya_headers)
    [serve] = [x for x in progress.json()["axes"] if x["skill"] == "serve"]
    assert (serve["lessons"], serve["lessonsText"]) == (1, "1 lesson")
    await ended(d)
    progress = await api.get(f"/v1/players/{maya['playerId']}/progress", headers=maya_headers)
    by_skill = {x["skill"]: x for x in progress.json()["axes"]}
    assert by_skill["backhand"]["lessons"] == 1
    assert (by_skill["serve"]["lessons"], by_skill["serve"]["lessonsText"]) == (2, "2 lessons")


async def test_usual_focus_saved_texts_for_one_and_none(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Solo Rivera")
    solo = await world.lesson(teacher, title="Solo")
    saved = await api.put(f"/v1/coach/offerings/{solo['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve"]})
    assert saved.status_code == 200, saved.text[:300]
    assert saved.json()["updatedLessons"] == 1
    assert saved.json()["text"] == "Saved. 1 upcoming lesson uses it."
    group = await world.lesson(teacher, title="Duo", capacity=4, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [group["offering"]["id"]])
    for row in rows:
        await started(row["id"])
    saved = await api.put(f"/v1/coach/offerings/{group['offering']['id']}/skills", headers=teacher_headers, json={"skills": ["serve"]})
    assert saved.json()["updatedLessons"] == 0
    assert saved.json()["text"] == "Saved. New lessons will use it."


async def test_clearing_session_skills_empties_focus(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Clear Rivera")
    group = await world.lesson(teacher, title="Drills", capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    saved = await api.put(f"/v1/coach/sessions/{row['id']}/skills", headers=teacher_headers, json={"skills": ["serve"]})
    assert saved.status_code == 200, saved.text[:300]
    cleared = await api.put(f"/v1/coach/sessions/{row['id']}/skills", headers=teacher_headers, json={"skills": []})
    assert cleared.status_code == 200, cleared.text[:300]
    assert cleared.json() == {"skills": [], "text": None}
