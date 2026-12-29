from app.domains.accounts.service.players import effective_birth_date


def test_effective_birth_date_prefers_the_date() -> None:
    assert effective_birth_date({"birthDate": "2014-03-03", "birthYear": 2015}) == "2014-03-03"


def test_effective_birth_date_treats_a_year_as_dec_31() -> None:
    assert effective_birth_date({"birthDate": None, "birthYear": 2015}) == "2015-12-31"


def test_effective_birth_date_without_either_is_none() -> None:
    assert effective_birth_date({"birthDate": None, "birthYear": None}) is None
