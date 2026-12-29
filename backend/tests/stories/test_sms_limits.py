from __future__ import annotations

import httpx

from tests.api.people import refusal


async def test_only_us_canada_numbers_and_sixty_codes_an_hour(api: httpx.AsyncClient) -> None:
    denied = await api.post("/v1/auth/codes", json={"phone": "+44 7911 123456", "intent": "signUp"})
    assert refusal(denied)[2] == "phone_not_supported", denied.text[:300]
    headers = {"X-Forwarded-For": "203.0.113.9"}
    for i in range(60):
        sent = await api.post("/v1/auth/codes", headers=headers, json={"phone": f"(415) 555-{1000 + i:04d}", "intent": "signUp"})
        assert sent.status_code in (200, 201), (i, sent.text[:200])
    capped = await api.post("/v1/auth/codes", headers=headers, json={"phone": "(415) 555-0150", "intent": "signUp"})
    assert refusal(capped)[2] == "rate_limited", capped.text[:300]
    other = await api.post("/v1/auth/codes", headers={"X-Forwarded-For": "198.51.100.7"}, json={"phone": "(415) 555-0151", "intent": "signUp"})
    assert other.status_code in (200, 201), other.text[:300]
    assert other.json()["phone"] == "+14155550151"
