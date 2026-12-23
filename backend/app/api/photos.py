from fastapi import APIRouter, Request, Response

from app.api.http import error_reply, request_id
from app.api.methods import MethodsRoute
from app.api.session import current_actor
from app.core.db import db
from app.domains.photos.service import photos

router = APIRouter(route_class=MethodsRoute)


def _not_found() -> Response:
    return Response(
        b"Not found",
        404,
        {"Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/api/photos/{id}")
async def get_photo(request: Request, id: str) -> Response:
    rid = request_id(request)
    try:
        viewer = await current_actor(request)
        photo = await photos.get_photo(db, id, viewer)
        if photo is None:
            return _not_found()
        headers = (
            {"Cache-Control": "private, no-store", "Vary": "Authorization, Cookie"}
            if photo["protectedKid"]
            else {"Cache-Control": "private, max-age=31536000, immutable"}
        )
        return Response(photo["bytes"], 200, {"Content-Type": photo["contentType"], "X-Content-Type-Options": "nosniff", **headers})
    except Exception as error:
        return error_reply(error, rid, "photos.get_failed")
