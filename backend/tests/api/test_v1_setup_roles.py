from uuid import uuid4

import httpx
import pytest

from tests.api.test_v1_setup import _fresh, _new

CHILD = {"displayName": "Avery", "birthYear": 2016, "guardianConsent": True, "interests": []}
NOBODY = {"displayName": "Nina Park", "adult": True, "city": None, "playsTennis": False, "booksForKids": False, "offersCoaching": False, "offersHitting": False}
PLAYS = {"playsTennis": True, "level": {"tier": "beginner"}, "goals": ["Get fit"]}
PARENT = {"booksForKids": True, "kids": [CHILD]}


@pytest.mark.parametrize(
    ("who", "answers", "then", "children"),
    [
        ("parent", PARENT, "return", 1),
        ("player", PLAYS, "return", 0),
        ("coach", {"offersCoaching": True}, "business", 0),
        ("twice", {"offersCoaching": True, "offersHitting": True}, "business", 0),
        ("family", {**PARENT, **PLAYS}, "return", 1),
        ("coaching-parent", {**PARENT, "offersCoaching": True}, "business", 1),
    ],
)
async def test_the_website_saves_each_role_once_at_the_end(api: httpx.AsyncClient, who: str, answers: dict, then: str, children: int) -> None:
    _, headers = await _fresh(api, f"end{who}")
    once = {**headers, "Idempotency-Key": uuid4().hex}
    done = await api.post("/v1/me/onboarding", headers=once, json={**NOBODY, **answers})
    assert (done.status_code, done.json()["next"]) == (200, then)
    repeated = await api.post("/v1/me/onboarding", headers=once, json={**NOBODY, **answers})
    assert repeated.json()["kids"] == done.json()["kids"]
    late = await api.post("/v1/me/onboarding", headers=_new(headers), json={**NOBODY, **answers})
    if then == "business":
        assert late.status_code == 200
    else:
        assert (late.status_code, late.json()["error"]["details"]["reason"]) == (409, "already_onboarded")
    listed = (await api.get("/v1/players", headers=headers)).json()["items"]
    assert len([one for one in listed if one["guardianUserId"]]) == children


async def test_a_parent_needs_a_child_and_a_consent(api: httpx.AsyncClient) -> None:
    _, headers = await _fresh(api, "endnochild")
    alone = await api.post("/v1/me/onboarding", headers=_new(headers), json={**NOBODY, "booksForKids": True})
    assert alone.json()["error"]["details"]["reason"] == "kids_required"
    unsure = await api.post("/v1/me/onboarding", headers=_new(headers), json={**NOBODY, "booksForKids": True, "kids": [{**CHILD, "guardianConsent": False}]})
    assert unsure.json()["error"]["details"]["reason"] == "guardian_consent_required"
