import re

import httpx

from app.domains.events.service.links import verify_registration_token
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.money import camp_world


async def test_feed_signup_links_carry_signed_registration_urls(api: httpx.AsyncClient) -> None:
    _t, _coach, maya, _event_id, _option_id, reg_id = await camp_world(api)
    feed = await api.put("/v1/calendar/feed", headers=keyed(await on_the_phone(maya)), json={}, timeout=120.0)
    assert feed.status_code == 200, feed.text[:200]
    url = feed.json()["httpsUrl"]
    path = "/" + url.split("://", 1)[1].split("/", 1)[1]
    got = await api.get(path)
    assert got.status_code == 200, got.text[:200]
    unfolded = got.text.replace("\r\n ", "")
    found = re.search(r"/r/" + re.escape(reg_id) + r"\?t=([A-Za-z0-9_-]{32})", unfolded)
    assert found, got.text[:500]
    assert verify_registration_token(reg_id, found.group(1)) is True
    assert verify_registration_token(reg_id, "0" * 32) is False
    assert verify_registration_token(reg_id, None) is False
