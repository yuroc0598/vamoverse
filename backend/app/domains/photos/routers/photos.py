from typing import Annotated, Any

from fastapi import APIRouter, Path

from app.api.deps import SAME_PAGE_IF_SENT, CurrentUser, Database, tracks
from app.api.route import ApiRoute
from app.domains.photos.schemas import PhotoIn
from app.domains.photos.service import photos
from app.domains.photos.types import PhotoResult

router = APIRouter(tags=["photos"], route_class=ApiRoute)
PlayerId = Annotated[str, Path(alias="playerId", min_length=1, max_length=80)]


def _whose(given: dict[str, Any]) -> dict[str, Any]:
    return {"forJunior": "playerId" in given}


@router.put(
    "/me/photo",
    dependencies=[SAME_PAGE_IF_SENT, tracks("photo.set", extra=_whose)],
    summary="Set or change your profile photo. JPEG, PNG, WebP or AVIF as base64, up to 10 MB.",
)
async def set_my_photo(db: Database, actor: CurrentUser, wish: PhotoIn) -> PhotoResult:
    return await photos.set_photo(db, actor, None, wish.image)


@router.delete("/me/photo", dependencies=[SAME_PAGE_IF_SENT, tracks("photo.removed", extra=_whose)], summary="Remove your profile photo.")
async def remove_my_photo(db: Database, actor: CurrentUser) -> PhotoResult:
    return await photos.remove_photo(db, actor, None)


@router.put("/players/{playerId}/photo", dependencies=[SAME_PAGE_IF_SENT, tracks("photo.set", extra=_whose)], summary="Set or change a junior's profile photo.")
async def set_player_photo(db: Database, actor: CurrentUser, player_id: PlayerId, wish: PhotoIn) -> PhotoResult:
    return await photos.set_photo(db, actor, player_id, wish.image)


@router.delete("/players/{playerId}/photo", dependencies=[SAME_PAGE_IF_SENT, tracks("photo.removed", extra=_whose)], summary="Remove a junior's profile photo.")
async def remove_player_photo(db: Database, actor: CurrentUser, player_id: PlayerId) -> PhotoResult:
    return await photos.remove_photo(db, actor, player_id)
