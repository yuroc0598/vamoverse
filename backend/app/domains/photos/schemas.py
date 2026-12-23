from typing import Annotated

from pydantic import Field

from app.core.bodies import Body


class PhotoIn(Body):
    image: Annotated[str, Field(max_length=16_000_000, description="The photo as base64: JPEG, PNG, WebP or AVIF, up to 10 MB.")]
