import pytest

from app.core.text import fill

ODD_NAMES = ["{title}", "{coach}", "{kid}", "{amount} {how}", "$&", "\\1", "%s", "{", "{}", "{0}"]


@pytest.mark.parametrize("name", ODD_NAMES)
def test_a_name_in_a_text_stays_as_it_is(name: str) -> None:
    assert fill("{kid} is in {title} · {when}, {kid}", kid=name, title=name, when="9 AM") == f"{name} is in {name} · 9 AM, {name}"
