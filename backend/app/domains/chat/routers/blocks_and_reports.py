from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import QUEUES_NOTHING, CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.chat.group_schemas import GroupReportForm, PersonReport
from app.domains.chat.service import blocks as blocking
from app.domains.chat.service import reports as reporting

router = APIRouter(prefix="/threads", tags=["threads"], route_class=ApiRoute)
ThreadId = Annotated[str, Path(alias="threadId")]


@router.put("/{threadId}/block", status_code=204, dependencies=[tracks("chat.blocked")], summary="Block the other person in a 1:1 chat.")
async def block_thread(db: Database, actor: CurrentUser, thread_id: ThreadId) -> None:
    await blocking.block_thread(db, actor, thread_id)


@router.delete("/{threadId}/block", status_code=204, dependencies=[tracks("chat.unblocked")], summary="Undo your block from that chat.")
async def unblock_thread(db: Database, actor: CurrentUser, thread_id: ThreadId) -> None:
    await blocking.unblock_thread(db, actor, thread_id)


@router.post(
    "/{threadId}/report", status_code=status.HTTP_204_NO_CONTENT, dependencies=[ONCE, tracks("chat.reported")], summary="Report the other person in a 1:1 chat."
)
async def report_thread(db: Database, actor: CurrentUser, thread_id: ThreadId, report: PersonReport) -> None:
    await reporting.report_person(db, actor, thread_id, report.reason, report.evidence_message_ids)


@router.post("/{threadId}/group-report", status_code=status.HTTP_204_NO_CONTENT, dependencies=[ONCE, QUEUES_NOTHING], summary="Report a group chat you are in.")
async def report_thread_group(db: Database, actor: CurrentUser, thread_id: ThreadId, report: GroupReportForm) -> None:
    await reporting.report_group_conversation(db, actor, thread_id, report.reason)
