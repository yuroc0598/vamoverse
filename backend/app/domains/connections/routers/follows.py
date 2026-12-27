from typing import Annotated

from fastapi import APIRouter, Path, Response, status

from app.api.deps import CurrentUser, Database
from app.api.once import ONCE
from app.api.paging import PageOf
from app.api.route import ApiRoute
from app.domains.connections.schemas import FollowBody
from app.domains.connections.service import follows
from app.domains.connections.types import FollowPage, FollowResult

router = APIRouter(prefix="/follows", tags=["follows"], route_class=ApiRoute)
UserId = Annotated[str, Path(alias="userId", min_length=1, max_length=80)]


@router.post("", dependencies=[ONCE], summary="Follow someone. Mutual follows are connected.")
async def follow_person(db: Database, actor: CurrentUser, response: Response, body: FollowBody) -> FollowResult:
    done = await follows.follow(db, actor, body.user_id, "tap")
    response.status_code = status.HTTP_201_CREATED if done["created"] else status.HTTP_200_OK
    return {"following": done["following"], "connected": done["connected"], "created": done["created"]}


@router.delete("/{userId}", status_code=status.HTTP_204_NO_CONTENT, summary="Unfollow someone. Ending a connection restarts both message counts.")
async def unfollow_person(db: Database, actor: CurrentUser, user_id: UserId) -> None:
    await follows.unfollow(db, actor, user_id)


@router.get("/following", summary="People you follow, by name.")
async def list_following(db: Database, actor: CurrentUser, page: PageOf) -> FollowPage:
    items, cursor = await follows.following_list(db, actor, page)
    return {"items": items, "nextCursor": cursor}


@router.get("/followers", summary="People who follow you: new first, then to follow back, then by name.")
async def list_followers(db: Database, actor: CurrentUser, page: PageOf) -> FollowPage:
    items, cursor = await follows.followers_list(db, actor, page)
    return {"items": items, "nextCursor": cursor}


@router.get("/connected", summary="People you both follow each other with, by name.")
async def list_connected(db: Database, actor: CurrentUser, page: PageOf) -> FollowPage:
    items, cursor = await follows.connected_list(db, actor, page)
    return {"items": items, "nextCursor": cursor}


@router.post("/followers/seen", status_code=status.HTTP_204_NO_CONTENT, summary="Mark your followers as seen when you leave the page.")
async def mark_followers_seen(db: Database, actor: CurrentUser) -> None:
    await follows.mark_followers_seen(db, actor)
