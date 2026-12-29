import base64
import io

import httpx
from PIL import Image

from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people
from tests.stories.conftest import keyed


def _blank_png() -> str:
    frame = Image.new("RGB", (200, 200), "white")
    out = io.BytesIO()
    frame.save(out, format="PNG")
    return base64.b64encode(out.getvalue()).decode()


def _venmo_qr_png() -> str:
    return (
        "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"
    )


async def test_qr_upload_refuses_bad_pictures(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    coach = keyed(await on_the_phone(teacher))
    blank = await api.put("/v1/coach/pay-methods/venmo/qr", headers=coach, json={"contentType": "image/png", "data": _blank_png()})
    assert refusal(blank)[1:3] == ("bad_request", "qr_not_found"), blank.text[:200]
    wrong = await api.put(
        "/v1/coach/pay-methods/zelle/qr",
        headers=keyed(await on_the_phone(teacher)),
        json={"contentType": "image/png", "data": _venmo_qr_png()},
    )
    assert refusal(wrong)[1:3] == ("bad_request", "qr_wrong_kind"), wrong.text[:200]
    garbage = await api.put(
        "/v1/coach/pay-methods/venmo/qr",
        headers=keyed(await on_the_phone(teacher)),
        json={"contentType": "image/png", "data": base64.b64encode(b"not an image").decode()},
    )
    assert refusal(garbage)[1:3] == ("bad_request", "image_invalid"), garbage.text[:200]
    huge = await api.put(
        "/v1/coach/pay-methods/venmo/qr", headers=keyed(await on_the_phone(teacher)), json={"contentType": "image/png", "data": "A" * 4_000_001}
    )
    assert refusal(huge)[1:3] == ("bad_request", "image_too_large"), huge.text[:200]


async def test_settings_tell_what_each_method_needs(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    settings = await api.get("/v1/coach/settings", headers=keyed(await on_the_phone(teacher)))
    assert settings.status_code == 200, settings.text[:200]
    choices = {c["value"]: c["reason"] for c in settings.json()["payHow"]["methodChoices"]}
    assert choices == {"card": "payouts_not_connected", "venmo": "venmo_not_set_up", "zelle": "zelle_not_set_up", "cash": None}


async def test_zelle_email_sets_up_and_stays_while_taken(api: httpx.AsyncClient) -> None:
    teacher, _ = await people.coach()
    coach = keyed(await on_the_phone(teacher))
    updated = await api.patch("/v1/coach/pay-methods", headers=coach, json={"zelleContact": "alex@example.com"})
    assert updated.status_code == 200, updated.text[:200]
    assert next(c for c in updated.json()["methodChoices"] if c["value"] == "zelle")["allowed"] is True
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=3000, methods=["zelle"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Maya Chen")
    made = await world.booked(person, session["id"], method="zelle")
    detail = await api.get(f"/v1/bookings/{made['booking']['id']}", headers=keyed(await on_the_phone(person)))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["howToPay"]["zelle"] == {"qr": None, "contact": "alex@example.com"}
    stuck = await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"zelleContact": None})
    assert refusal(stuck)[1:3] == ("conflict", "method_in_use"), stuck.text[:200]
