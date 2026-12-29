from app.domains.events.service import eligibility


def _limits(**over) -> dict:
    base = {
        "audience": "adults",
        "ageMin": None,
        "ageMax": None,
        "levelSystem": None,
        "levelMin": None,
        "levelMax": None,
        "levelTiers": None,
        "requireLinkedRating": False,
        "gender": None,
        "drawMade": False,
        "doubles": False,
    }
    base.update(over)
    return base


def _player(**over) -> dict:
    base = {
        "guardianUserId": None,
        "gender": None,
        "birthYear": None,
        "ntrp": 3.0,
        "wtn": None,
        "utrSingles": None,
        "utrDoubles": None,
        "tier": None,
        "displayName": "Pat Kim",
        "utrProfileId": None,
    }
    base.update(over)
    return base


def _opts(**over) -> dict:
    base = {"age_on_date": None, "seats_left": 5, "is_open": True, "already_registered": False, "what": "camp"}
    base.update(over)
    return base


def test_eligibility_branches() -> None:
    assert eligibility.eligibility_for(_limits(), _player(), options=_opts())["eligible"] is True
    assert eligibility.eligibility_for(_limits(), _player(), options=_opts(already_registered=True))["reason"] == "already_registered"
    assert eligibility.eligibility_for(_limits(), _player(guardianUserId="usr_1"), options=_opts())["reason"] == "audience_adults"
    assert eligibility.eligibility_for(_limits(audience="juniors"), _player(), options=_opts())["reason"] == "audience_juniors"
    assert eligibility.eligibility_for(_limits(ageMin=10, ageMax=14), _player(birthYear=2000), options=_opts(age_on_date="2030-12-31"))["reason"] == "too_old"
    young = _player(guardianUserId="usr_1", birthYear=2025)
    opts = _opts(age_on_date="2030-12-31")
    assert eligibility.eligibility_for(_limits(audience="juniors", ageMin=10, ageMax=14), young, options=opts)["reason"] == "too_young"
    assert eligibility.eligibility_for(_limits(drawMade=True), _player(), options=_opts())["reason"] == "draw_made"
    assert eligibility.eligibility_for(_limits(), _player(), options=_opts(seats_left=0))["waitlist"] is True


def test_eligibility_level_and_open_branches() -> None:
    bare = _player(ntrp=None, wtn=None, utrSingles=None, utrDoubles=None, tier=None)
    assert eligibility.eligibility_for(_limits(levelSystem="utr"), bare, options=_opts())["reason"] == "rating_or_tier_missing"
    assert eligibility.eligibility_for(_limits(ageMin=10), bare, options=_opts(age_on_date="2030-12-31"))["eligible"] is True
    grown = eligibility.eligibility_for(_limits(ageMin=10), _player(birthYear=2000), options=_opts(age_on_date="2030-12-31"))
    assert grown["eligible"] is True
    assert eligibility.eligibility_for(_limits(levelSystem="utr", levelMax=5.0), _player(utrSingles=9.0), options=_opts())["reason"] == "level_above"
    assert (
        eligibility.eligibility_for(_limits(levelSystem="utr", requireLinkedRating=True), _player(utrSingles=9.0), options=_opts())["reason"]
        == "rating_not_linked"
    )
    assert eligibility.eligibility_for(_limits(levelTiers=["green_ball"]), _player(tier=None), options=_opts())["reason"] == "tier_required"
    assert eligibility.eligibility_for(_limits(levelSystem="utr"), _player(ntrp=None, tier="green_ball"), options=_opts())["reason"] == "rating_required"
    assert eligibility.eligibility_for(_limits(), _player(), options=_opts(is_open=False)) == {
        "eligible": False,
        "waitlist": False,
        "reason": None,
        "message": None,
    }
