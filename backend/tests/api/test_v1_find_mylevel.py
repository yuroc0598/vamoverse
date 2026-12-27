import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _rated(name: str, ntrp: float | None = None, utr: float | None = None) -> dict:
    person = await world.player(name)
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
    await db.db.query("UPDATE players SET ntrp = $2, utr_singles = $3 WHERE id = $1", [player["id"], ntrp, utr])
    return person


async def _names(api: httpx.AsyncClient, phone: dict[str, str], query: str, **params: object) -> list[str]:
    found = (await api.post("/v1/people/search", headers=phone, json={"query": query, **params})).json()
    return sorted(r["name"] for r in found["results"])


async def test_mine_matches_own_ntrp_within_half_point(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await _rated("Sam Seeker", ntrp=3.5))
    await _rated("Nina Low", ntrp=3.0)
    await _rated("Nina High", ntrp=4.0)
    await _rated("Nina Far", ntrp=4.5)
    await _rated("Nina Flat", ntrp=2.5)
    assert await _names(api, seeker, "Nina", level="mine") == ["Nina High", "Nina Low"]


async def test_mine_matches_explicit_utr_without_conversion(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await _rated("Uma Ten", utr=10.0)
    await _rated("Uma Eleven", utr=11.0)
    await _rated("Uma Twelve", utr=11.5)
    await _rated("Uma Ntrp", ntrp=5.0)
    assert await _names(api, seeker, "Uma", level="mine", levelScale="utr", levelValue=10.5) == ["Uma Eleven", "Uma Ten"]


async def test_mine_without_rating_or_pair_finds_nothing(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await _rated("Nina Low", ntrp=3.0)
    assert await _names(api, seeker, "Nina", level="mine") == []
    refused = await api.post("/v1/people/search", headers=seeker, json={"query": "Nina", "level": "mine", "levelScale": "ntrp"})
    assert refused.status_code == 422, refused.text[:200]


async def test_low_and_high_still_work(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    await _rated("Nina Low", ntrp=3.0)
    await _rated("Nina High", ntrp=4.5)
    assert await _names(api, seeker, "Nina", level="low") == ["Nina Low"]
    assert await _names(api, seeker, "Nina", level="high") == ["Nina High"]


async def test_two_ratings_use_utr_singles_and_say_so(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await _rated("Sam Seeker", ntrp=3.5, utr=8.0))
    await _rated("Uma Near", utr=8.2)
    await _rated("Nina Near", ntrp=3.5)
    found = (await api.post("/v1/people/search", headers=seeker, json={"query": "Near", "level": "mine"})).json()
    assert [r["name"] for r in found["results"]] == ["Uma Near"]
    assert found["levelBasis"] == {"scale": "utr", "value": 8.0}


async def test_explicit_pair_is_echoed_and_null_without_basis(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await world.player("Sam Seeker"))
    sent = (await api.post("/v1/people/search", headers=seeker, json={"query": "Uma", "level": "mine", "levelScale": "utr", "levelValue": 10.5})).json()
    assert sent["levelBasis"] == {"scale": "utr", "value": 10.5}
    plain = (await api.post("/v1/people/search", headers=seeker, json={"query": "Uma", "level": "mine"})).json()
    assert plain["levelBasis"] is None


async def _tiered(name: str, tier: str) -> dict:
    person = await world.player(name)
    await db.db.query("UPDATE players SET tier = $2 WHERE user_id = $1 AND removed_at IS NULL", [person["userId"], tier])
    return person


async def test_beginner_counts_as_ntrp_1_5_both_ways(api: httpx.AsyncClient) -> None:
    seeker = await on_the_phone(await _tiered("Sam Seeker", "beginner"))
    await _rated("Nina One", ntrp=1.0)
    await _rated("Nina Two", ntrp=2.0)
    await _rated("Nina Three", ntrp=3.0)
    await _tiered("Nina New", "beginner")
    green = await world.junior(await world.player("Pat Elder"), "Nina Green", 2015)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [green["id"]])
    found = (await api.post("/v1/people/search", headers=seeker, json={"query": "Nina", "level": "mine"})).json()
    assert sorted(r["name"] for r in found["results"]) == ["Nina New", "Nina One", "Nina Two"]
    assert found["levelBasis"] == {"scale": "ntrp", "value": 1.5}
    numbered = await on_the_phone(await _rated("Uma Numbered", ntrp=1.5))
    assert await _names(api, numbered, "Nina", level="mine") == ["Nina New", "Nina One", "Nina Two"]
