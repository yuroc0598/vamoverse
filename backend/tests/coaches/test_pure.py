import pytest

from app.core.errors import AppError
from app.domains.coaches.service.profile import slugify
from app.domains.progress.service.progress import focus_view, refuse_match_plan


def test_focus_view():
    assert focus_view([]) == {"skills": [], "text": None}
    assert focus_view(["serve", "forehand"]) == {"skills": ["serve", "forehand"], "text": "Serve, Forehand"}


def test_refuse_match_plan():
    refuse_match_plan("camp", ["day"])
    refuse_match_plan("match", [])
    refuse_match_plan("match", None)
    with pytest.raises(AppError) as error:
        refuse_match_plan("match", ["day"])
    assert error.value.code == "bad_request" and error.value.reason == "match_no_plan"


def test_slugify():
    assert slugify("Alex Rivera") == "alex-rivera"
    assert slugify("Zoë Müller") == "zoe-muller"
    assert slugify("Al") == "pro-al"
    assert slugify("!!!") == "pro-coach"
