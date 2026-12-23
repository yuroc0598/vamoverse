import base64
import io

import pytest
from PIL import Image

from app.core.errors import AppError
from app.domains.photos.service.photos import _process_photo


def _sent(image: Image.Image, kind: str) -> str:
    out = io.BytesIO()
    image.save(out, kind)
    return base64.b64encode(out.getvalue()).decode()


@pytest.mark.parametrize("kind", ["JPEG", "PNG", "WEBP", "AVIF"])
def test_every_accepted_kind_becomes_a_square_jpeg(kind: str) -> None:
    stored = Image.open(io.BytesIO(_process_photo(_sent(Image.new("RGB", (300, 200), (200, 30, 30)), kind))))
    red, green, blue = stored.convert("RGB").getpixel((256, 256))
    assert (stored.format, stored.size) == ("JPEG", (512, 512))
    assert abs(red - 200) < 8 and abs(green - 30) < 8 and abs(blue - 30) < 8


def test_transparent_parts_turn_black() -> None:
    stored = Image.open(io.BytesIO(_process_photo(_sent(Image.new("RGBA", (40, 40), (255, 255, 255, 0)), "PNG"))))
    assert max(stored.convert("RGB").getpixel((256, 256))) < 5


@pytest.mark.parametrize("sent", ["", "0", "not base64!", base64.b64encode(b"hello").decode(), _sent(Image.new("RGB", (9, 9)), "GIF")])
def test_anything_else_is_not_a_photo(sent: str) -> None:
    with pytest.raises(AppError) as refused:
        _process_photo(sent)
    assert refused.value.details == {"reason": "not_image", "field": "image"}
