from collections.abc import Callable
from typing import Any, TypedDict


class ActionCard(TypedDict):
    command: str
    description: str
    note: str


class PendingAction(TypedDict):
    id: str
    actions: list[ActionCard]


class HistoryMessage(TypedDict):
    role: str
    text: str


class ThreadHistory(TypedDict):
    threadId: str | None
    messages: list[HistoryMessage]
    pendingAction: PendingAction | None


class History(ThreadHistory):
    enabled: bool


class ActionOutcome(TypedDict):
    summary: str
    ok: bool
    message: str


class ResolveOutcomes(TypedDict):
    outcomes: list[ActionOutcome]


class AssistantReply(TypedDict):
    threadId: str
    reply: str
    pendingAction: PendingAction | None


class ModelClient(TypedDict):
    create: Callable[..., Any]


class AssistantTool(TypedDict):
    name: str
    description: str
    input_schema: dict[str, Any]


class ToolTarget(TypedDict):
    command: str
    mutates: bool


class AssistantTools(TypedDict):
    tools: list[AssistantTool]
    byName: dict[str, ToolTarget]
