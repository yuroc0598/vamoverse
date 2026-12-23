from typing import Any

from app.commands.registry import Context, command
from app.domains.photos.inputs import RemovePhotoInput, SetPhotoInput
from app.domains.photos.service import photos


@command(
    "photos.set",
    access="user",
    mutates=True,
    assistant=False,
    chat_boundary="web-session-if-sent",
    summary="Set or change a profile photo: yours (no playerId), or a junior you manage (playerId). image is the file as base64 (a data URL is fine): JPEG, PNG or WebP (AVIF works too), up to 10 MB. It’s cropped square to 512px and saved without its metadata. Returns the new photoUrl; the old photo is deleted.",
)
async def set_photo(ctx: Context, data: SetPhotoInput) -> Any:
    return await photos.set_photo(ctx.db, ctx.me, data.player_id, data.image)


@command(
    "photos.remove",
    access="user",
    mutates=True,
    chat_boundary="web-session-if-sent",
    summary="Remove a profile photo: yours (no playerId), or a junior you manage (playerId).",
)
async def remove_photo(ctx: Context, data: RemovePhotoInput) -> Any:
    return await photos.remove_photo(ctx.db, ctx.me, data.player_id)
