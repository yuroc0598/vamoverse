import base64
import io

import pytest
from PIL import Image

from app.core.errors import AppError
from app.domains.photos.service.photos import MAX_BYTES, _process_photo


def _bytes(image: Image.Image, kind: str = "PNG") -> str:
    out = io.BytesIO()
    image.save(out, kind)
    return base64.b64encode(out.getvalue()).decode()


def _refusal(image: str) -> AppError:
    with pytest.raises(AppError) as caught:
        _process_photo(image)
    return caught.value


def test_process_photo_accepts_plain_and_data_urls() -> None:
    image = _bytes(Image.new("RGB", (600, 600), (200, 30, 30)))
    assert _process_photo(image)[:2] == b"\xff\xd8"
    assert _process_photo(f"data:image/png;base64,{image}")[:2] == b"\xff\xd8"


def test_process_photo_refuses_garbage() -> None:
    assert _refusal("").details["reason"] == "not_image"
    assert _refusal("not base64 at all!").details["reason"] == "not_image"
    assert _refusal("0").details["reason"] == "not_image"
    assert _refusal("ab").details["reason"] == "not_image"
    assert _refusal(base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode()).details["reason"] == "not_image"
    assert _refusal(_bytes(Image.new("RGB", (10, 10), (200, 30, 30)), "GIF")).details["reason"] == "not_image"


def test_process_photo_refuses_too_big() -> None:
    big = base64.b64encode(b"0" * (MAX_BYTES + 1)).decode()
    refused = _refusal(big)
    assert (refused.code, refused.details["reason"]) == ("bad_request", "photo_too_big")


def test_process_photo_flattens_transparency() -> None:
    image = _bytes(Image.new("RGBA", (600, 600), (200, 30, 30, 128)))
    assert _process_photo(image)[:2] == b"\xff\xd8"
