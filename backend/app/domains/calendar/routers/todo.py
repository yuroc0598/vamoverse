from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import FRESH_SPOTS, CurrentUser, Database
from app.api.route import ApiRoute
from app.core import clock
from app.domains.calendar.types import TodoItem, TodoList, TodoThread
from app.domains.todo.service import todo_list as lists
from app.domains.todo.service import todo_thread as threads

router = APIRouter(route_class=ApiRoute, tags=["todo"])
ItemId = Annotated[str, Path(alias="itemId", min_length=1, max_length=200, description="The item's id from your To do list or thread.")]
IncludeDone = Annotated[bool, Query(alias="includeDone", description="Also return finished items.")]


@router.get("/todo", dependencies=[FRESH_SPOTS], summary="Your To do list, across everything you do.")
async def list_todo(db: Database, me: CurrentUser, include_done: IncludeDone = False) -> TodoList:
    return await lists.todo_list(db, me, clock.fixture_business_now(), include_done)


@router.get("/todo/thread", summary="Your To do thread: open items and what you finished.")
async def get_todo_thread(db: Database, me: CurrentUser, include_done: IncludeDone = True) -> TodoThread:
    return await threads.todo_thread(db, me, clock.fixture_business_now(), include_done)


@router.get("/todo/items/{itemId}", summary="One To do item, open or done.")
async def get_todo_item(db: Database, me: CurrentUser, item_id: ItemId, include_done: IncludeDone = True) -> TodoItem:
    return await threads.todo_item(db, me, item_id, clock.fixture_business_now(), include_done)
