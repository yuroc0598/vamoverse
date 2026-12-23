from typing import Annotated, Any

from app.core.schemas import Input, Opt, Text, maximum

MAX_PHOTO_INPUT = 16_000_000


class SetPhotoInput(Input):
    chat_boundary: Any = None
    player_id: Opt[str] = None
    image: Annotated[str, Text(maximum(MAX_PHOTO_INPUT))]


class RemovePhotoInput(Input):
    chat_boundary: Any = None
    player_id: Opt[str] = None
