from __future__ import annotations

import base64
import io

import pytest
from PIL import Image

from app.core.errors import AppError
from app.domains.payments.service import payhow
from tests.world import coach


def _plain_png_b64() -> str:
    frame = Image.new("RGB", (120, 120), (240, 240, 240))
    out = io.BytesIO()
    frame.save(out, format="PNG")
    return base64.b64encode(out.getvalue()).decode()


async def test_damaged_base64_still_reads_image(database):
    teacher = await coach()
    damaged = _plain_png_b64().rstrip("=") + "…\n"
    with pytest.raises(AppError) as caught:
        await payhow.upload_qr(database, teacher["providerId"], {"kind": "venmo", "data": damaged})
    assert caught.value.details.get("reason") == "qr_not_found"


async def test_garbage_base64_is_not_an_image(database):
    teacher = await coach()
    with pytest.raises(AppError) as caught:
        await payhow.upload_qr(database, teacher["providerId"], {"kind": "venmo", "data": "!!!"})
    assert caught.value.details.get("reason") == "image_invalid"
