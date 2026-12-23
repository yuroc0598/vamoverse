from __future__ import annotations

import asyncio
import base64
import io
import re
from typing import TYPE_CHECKING

from PIL import Image, ImageOps

from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.whitespace import SPACE
from app.domains.accounts.service.players import require_managed_player
from app.domains.coaches.repo.blocks import blocks_any
from app.domains.photos.repo import photos as repo
from app.shared.wording import PHOTO_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.photos.types import PhotoFile, PhotoResult, PhotoTarget

PHOTO_PATH = "/api/photos/"

MAX_BYTES = 10 * 1024 * 1024

MAX_PIXELS = 50_000_000

FORMATS = {"jpeg", "png", "webp", "avif"}

ID = re.compile(r"\Apho_[0-9a-f]{32}\Z")

_RAW = re.compile(r"\A[A-Za-z0-9+/]+={0,2}\Z")

_WS = re.compile(f"[{re.escape(SPACE)}]")


def _not_image() -> AppError:
    return fail.bad_request(PHOTO_COPY["notImage"], {"reason": "not_image", "field": "image"})


def _process_photo(image: str) -> bytes:
    raw = _WS.sub("", re.sub(r"\Adata:image/[a-z+.\-]+;base64,", "", image, count=1, flags=re.IGNORECASE))
    if not raw or _RAW.fullmatch(raw) is None:
        raise _not_image()
    try:
        cleaned = raw[:-1] if len(raw) % 4 == 1 else raw
        decoded = base64.b64decode(cleaned)
    except Exception:
        raise _not_image() from None
    if not decoded:
        raise _not_image()
    if len(decoded) > MAX_BYTES:
        raise fail.bad_request(PHOTO_COPY["tooBig"], {"reason": "photo_too_big", "field": "image"})
    try:
        with Image.open(io.BytesIO(decoded)) as probe:
            detected = (probe.format or "").lower()
            pixels = probe.width * probe.height
        if detected not in FORMATS or pixels > MAX_PIXELS:
            raise _not_image()
        with Image.open(io.BytesIO(decoded)) as img:
            upright = ImageOps.exif_transpose(img)
            if upright.has_transparency_data:
                upright = Image.alpha_composite(Image.new("RGBA", upright.size, "black"), upright.convert("RGBA"))
            fitted = ImageOps.fit(upright.convert("RGB"), (512, 512), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            fitted.save(out, "JPEG", quality=82, optimize=True, progressive=True)
            return out.getvalue()
    except Exception as error:
        if isinstance(error, AppError):
            raise
        raise _not_image() from error


async def _target(db: Db, actor: Actor, player_id: str | None) -> PhotoTarget:
    if not player_id or player_id == actor["playerId"]:
        return {"table": "users", "id": actor["userId"], "playerId": None}
    player = await require_managed_player(db, actor, player_id)
    if player["guardianUserId"] != actor["userId"]:
        raise fail.not_found("Player")
    return {"table": "players", "id": player["id"], "playerId": player["id"]}


def _id_of(url: str | None) -> str | None:
    return url[len(PHOTO_PATH) :] if url and url.startswith(PHOTO_PATH) else None


async def _swap(db: Db, actor: Actor, player_id: str | None, photo: bytes | None) -> str | None:
    where = await _target(db, actor, player_id)
    table = where["table"]
    async with tx() as t:
        row = await repo.current_url(t, table, where["id"], table == "players")
        if row is None:
            raise fail.not_found("Player")
        old = row["url"]
        url: str | None = None
        if photo is not None:
            photo_id = new_id("pho")
            await repo.insert(t, photo_id, actor["userId"], where["playerId"], photo)
            url = f"{PHOTO_PATH}{photo_id}"
        await repo.set_avatar(t, table, where["id"], url)
        old_id = _id_of(old)
        if old_id:
            await repo.delete(t, old_id, actor["userId"])
        return url


async def set_photo(db: Db, actor: Actor, player_id: str | None, image: str) -> PhotoResult:
    url = await _swap(db, actor, player_id, await asyncio.to_thread(_process_photo, image))
    assert url is not None
    return {"photoUrl": url}


async def remove_photo(db: Db, actor: Actor, player_id: str | None) -> PhotoResult:
    await _swap(db, actor, player_id, None)
    return {"photoUrl": None}


async def get_photo(db: Db, photo_id: str, viewer: Actor | None) -> PhotoFile | None:
    if ID.fullmatch(photo_id) is None:
        return None
    row = await repo.by_id(db, photo_id, f"{PHOTO_PATH}{photo_id}", viewer["providerId"] if viewer else None)
    if row is None:
        return None
    if not row["playerId"]:
        return {"bytes": row["bytes"], "contentType": row["contentType"], "protectedKid": False}
    if viewer is None or viewer.get("resettingPassword") or row["removed"] or not row["current"]:
        return None
    provider = viewer["providerId"]
    if provider and await blocks_any(db, provider, [x for x in (row["owner"], row["guardian"]) if x]):
        return None
    allowed = row["owner"] == viewer["userId"] or row["guardian"] == viewer["userId"] or row["coached"]
    return {"bytes": row["bytes"], "contentType": row["contentType"], "protectedKid": True} if allowed else None
