from fastapi import APIRouter, status

from app.api.deps import QUEUES_NOTHING, SAME_PAGE, CurrentUser, Database
from app.api.once import Once
from app.api.route import ApiRoute
from app.domains.chat.group_schemas import NewChatGroup
from app.domains.chat.service import adult_group as groups
from app.domains.chat.service.contacts import list_contacts
from app.domains.chat.types import ContactList, NewGroupPeople, NewGroupResult

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)


@router.get("/contacts", summary="People you can start a chat with.")
async def list_chat_contacts(db: Database, actor: CurrentUser) -> ContactList:
    return await list_contacts(db, actor)


@router.post("/groups", status_code=status.HTTP_201_CREATED, dependencies=[SAME_PAGE, QUEUES_NOTHING], summary="Create a group of people you know.")
async def create_chat_group(actor: CurrentUser, group: NewChatGroup, key: Once) -> NewGroupResult:
    return await groups.new_group(actor, {"requestId": key, "name": group.name, "userIds": group.user_ids})


@router.get("/groups/people", dependencies=[SAME_PAGE], summary="Adults you can add to a new group of people you know.")
async def list_chat_group_people(db: Database, actor: CurrentUser) -> NewGroupPeople:
    return await groups.new_group_people(db, actor)
