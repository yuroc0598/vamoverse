import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _parent(api: httpx.AsyncClient, name: str = "Dan Cruz") -> tuple[dict, dict]:
    person = await world.player(name)
    return person, await on_the_phone(person)


def _year_ago(n: int) -> int:
    return int(world.today()[:4]) - n


async def _add(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/players", headers=headers, json=body)


async def test_birth_year_only_stores_no_date(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    made = await _add(api, phone, {"displayName": "Leo Cruz", "birthYear": _year_ago(11), "guardianConsent": True})
    assert made.status_code == 201, made.text[:200]
    kid = made.json()
    assert kid["guardianUserId"] is not None
    assert kid["userId"] is None
    assert kid["displayName"] == "Leo Cruz"
    assert kid["birthDate"] is None
    assert kid["birthYear"] == _year_ago(11)
    [row] = await _db.db.query("SELECT birth_date, birth_year FROM players WHERE id = $1", [kid["id"]])
    assert row == {"birth_date": None, "birth_year": _year_ago(11)}


async def test_birth_date_shape_stores_the_date(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    made = await _add(api, phone, {"displayName": "Mia Cruz", "birthDate": f"{_year_ago(12)}-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}})
    assert made.status_code == 201, made.text[:200]
    kid = made.json()
    assert kid["birthDate"] == f"{_year_ago(12)}-03-03"
    assert kid["birthYear"] is None
    assert kid["tier"] == "green_ball"


async def test_missing_level_starts_beginner(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    made = await _add(api, phone, {"displayName": "No Level", "birthYear": _year_ago(10), "guardianConsent": True})
    assert made.status_code == 201, made.text[:200]
    kid = made.json()
    assert [kid[k] for k in ("utrSingles", "utrDoubles", "ntrp", "wtn", "utrProfileId")] == [None] * 5
    assert kid["tier"] == "beginner"
    listed = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert next(p for p in listed if p["id"] == kid["id"])["needsRatingOrTier"] is False


async def test_year_only_counts_as_dec_31(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    edge = await _add(api, phone, {"displayName": "Edge", "birthYear": _year_ago(17), "guardianConsent": True})
    assert edge.status_code == 201, edge.text[:200]
    assert edge.json()["displayName"] == "Edge Cruz"
    assert refusal(await _add(api, phone, {"displayName": "Adult", "birthYear": _year_ago(18), "guardianConsent": True}))[0] in (400, 422)
    assert refusal(await _add(api, phone, {"displayName": "Future", "birthYear": _year_ago(-1), "guardianConsent": True})) == (
        422,
        "invalid_input",
        None,
    )


@pytest.mark.parametrize(
    ("body", "reason"),
    [
        ({"displayName": "No Birth", "guardianConsent": True}, "birth_required"),
        ({"birthYear": 2016, "guardianConsent": True}, "name_required"),
    ],
)
async def test_junior_needs_exactly_one_birth_and_a_name_and_consent(api: httpx.AsyncClient, body: dict, reason: str) -> None:
    _, phone = await _parent(api)
    assert refusal(await _add(api, phone, body)) == (400, "bad_request", reason)


async def test_both_birth_fields_and_refused_consent_fail(api: httpx.AsyncClient) -> None:
    _, phone = await _parent(api)
    both = await _add(api, phone, {"displayName": "Both", "birthDate": f"{_year_ago(10)}-01-01", "birthYear": _year_ago(10), "guardianConsent": True})
    assert refusal(both) == (400, "bad_request", "birth_required")
    no_consent = await _add(api, phone, {"displayName": "No Consent", "birthYear": _year_ago(10), "guardianConsent": False})
    assert refusal(no_consent)[0] == 422
