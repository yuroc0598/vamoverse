from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import FRESH_SPOTS, CurrentUser, Database
from app.api.route import ApiRoute
from app.core import clock
from app.domains.calendar.types import TodoItem, TodoList, TodoThread
from app.domains.todo.service import todo_list as lists
from app.domains.todo.service import todo_thread as threads

router = APIRouter(route_class=ApiRoute, tags=["todo"])
ItemId = Annotated[str, Path(alias="itemId", min_length=1, max_length=200, description="The item's id from your To do list or thread.")]


@router.get("/todo", dependencies=[FRESH_SPOTS], summary="Your To do list, across everything you do.")
async def list_todo(db: Database, me: CurrentUser) -> TodoList:
    return await lists.todo_list(db, me, clock.fixture_business_now())


@router.get("/todo/thread", summary="Your To do thread: open items and what you finished.")
async def get_todo_thread(db: Database, me: CurrentUser) -> TodoThread:
    return await threads.todo_thread(db, me, clock.fixture_business_now())


@router.get("/todo/items/{itemId}", summary="One To do item, open or done.")
async def get_todo_item(db: Database, me: CurrentUser, item_id: ItemId) -> TodoItem:
    return await threads.todo_item(db, me, item_id, clock.fixture_business_now())
