import base64
from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.payments.service import payhow as _payhow
from app.domains.payments.service.payhow import check_methods
from tests import world as _world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def test_pay_qr_upload_remove_and_guards(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:

    teacher = await money.coach(api, name="Coach Alex")
    base = keyed(await on_the_phone(teacher))
    bad = await api.put("/v1/coach/pay-methods/venmo/qr", headers=base, json={"contentType": "image/png", "data": base64.b64encode(b"not an image").decode()})
    assert bad.status_code == 400
    assert bad.json()["error"]["details"]["reason"] == "image_invalid"

    def _venmo_image(image: bytes) -> str | None:
        return "https://venmo.com/code?user_id=42"

    monkeypatch.setattr(_payhow, "_decode_qr", _venmo_image)
    tiny = base64.b64encode(b"x" * 64).decode()
    up = await api.put("/v1/coach/pay-methods/venmo/qr", headers=base, json={"contentType": "image/png", "data": tiny})
    assert up.status_code == 200, up.text[:200]
    [qr] = await _db.db.query("SELECT venmo_qr AS q FROM providers WHERE id = $1", [teacher["providerId"]])
    assert qr["q"] == "https://venmo.com/code?user_id=42"
    wrong = await api.put("/v1/coach/pay-methods/zelle/qr", headers=base, json={"contentType": "image/png", "data": tiny})
    assert wrong.status_code == 400
    assert wrong.json()["error"]["details"]["reason"] == "qr_wrong_kind"
    gone = await api.delete("/v1/coach/pay-methods/venmo/qr", headers=base)
    assert gone.status_code == 200, gone.text[:200]
    [cleared] = await _db.db.query("SELECT venmo_qr AS q FROM providers WHERE id = $1", [teacher["providerId"]])
    assert cleared["q"] is None

    try:
        await check_methods(_db.db, teacher["providerId"], 10000, ["card"])
        raise AssertionError("want method_not_set_up")
    except Exception as error:
        assert getattr(error, "code", "") in ("bad_request", "payment_required"), error

    zteacher = await money.coach(api, name="Coach Zee")
    zmade = await _world.camp(zteacher, methods=["zelle"], audience="juniors", options=[{"label": "Only", "priceCents": 10000}])
    zevent = zmade["event"]["id"]
    [zopt] = await _db.db.query("SELECT id FROM event_options WHERE event_id = $1 LIMIT 1", [zevent])
    zdave = await _world.player("Zed Kim")
    zkid = await _world.junior(zdave, "Zed Junior", _world.current_year() - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [zkid["id"]])
    zsigned = await api.post(
        f"/v1/events/{zevent}/registrations",
        headers={**keyed(await on_the_phone(zdave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": zopt["id"], "playerId": zkid["id"], "photoConsent": True, "method": "zelle"},
    )
    assert zsigned.status_code in (200, 201), zsigned.text[:200]
    await _db.db.query("UPDATE providers SET zelle_qr = 'zelle-code', zelle_contact = NULL WHERE id = $1", [zteacher["providerId"]])
    stuck = await api.delete("/v1/coach/pay-methods/zelle/qr", headers=keyed(await on_the_phone(zteacher)))
    assert stuck.status_code == 409
    _ = teacher


async def test_coach_pay_method_validation(api: httpx.AsyncClient) -> None:
    teacher = await money.coach(api, name="Coach Alex", card=True)
    base = keyed(await on_the_phone(teacher))
    bad_venmo = await api.patch("/v1/coach/pay-methods", headers=base, json={"venmoHandle": "not a handle!!"})
    assert bad_venmo.status_code == 400
    assert bad_venmo.json()["error"]["details"]["reason"] == "venmo_handle_invalid"
    bad_zelle = await api.patch("/v1/coach/pay-methods", headers=base, json={"zelleContact": "xx"})
    assert bad_zelle.status_code == 400
    assert bad_zelle.json()["error"]["details"]["reason"] == "zelle_contact_invalid"
    good = await api.patch("/v1/coach/pay-methods", headers=base, json={"venmoHandle": "alex-tennis"})
    assert good.status_code == 200, good.text[:200]
    using = await money.camp_world(api, methods=["venmo"])
    _t2, headers2, _m2, _e2, _o2, _r2 = using
    stuck = await api.patch("/v1/coach/pay-methods", headers=keyed(headers2), json={"venmoHandle": None})
    assert stuck.status_code == 409
