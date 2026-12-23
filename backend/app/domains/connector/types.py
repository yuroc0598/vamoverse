from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, NotRequired, TypedDict

from app.core.clock import Instant
from app.core.db import Db
from app.core.errors import AppError

type McpScope = Literal["read", "write"]

type McpRole = Literal["coach", "parent", "player", "hitter"]


class VerifiedToken(TypedDict):
    sub: str
    userId: str
    clientId: str
    clientName: str | None
    scopes: list[McpScope]
    roles: list[McpRole]
    providerId: str | None
    expiresAt: Instant


class TokenSource(TypedDict):
    resolve: Callable[..., Any]


type AuditStatus = Literal["error", "ok", "denied"]


class ToolCall(TypedDict):
    tool: str
    command: NotRequired[str]
    input: NotRequired[Any]
    scopes: list[McpScope]


type DraftVerdict = dict[str, Any]


class ConsentDecision(TypedDict):
    clientId: str
    scope: NotRequired[str]
    oauthQuery: NotRequired[str]
    claims: NotRequired[Any]


class ConnectedAssistant(TypedDict):
    clientId: str
    clientName: str
    scopes: list[Literal["read", "write"]]
    createdAt: Instant
    lastUsedAt: Instant | None


class Agent(TypedDict):
    clientId: str
    clientName: str
    scopes: list[McpScope]
    connectedAt: Instant
    lastUsedAt: Instant | None
    state: Literal["connected", "preapproved"]


class AgentList(TypedDict):
    grants: list[Agent]


class AvailableAgent(TypedDict):
    key: str
    name: str
    mcpUrl: str
    clientId: str
    connectUrl: str | None


class AvailableAgents(TypedDict):
    clients: list[AvailableAgent]


class AgentAllowed(TypedDict):
    preApproved: bool
    clientId: str
    clientName: str
    scopes: list[McpScope]
    expiresAt: Instant


class AgentGrant(TypedDict):
    grant: Agent


class RevokeNotice(TypedDict):
    title: str
    body: str


class AgentRevoked(TypedDict):
    revoked: bool
    notice: RevokeNotice | None


class OAuthClientView(TypedDict):
    clientId: str
    clientName: str
    scopes: list[Literal["read", "write"]]
    redirectUris: list[str]


type ConsentBlock = dict[str, Any]


class OAuthTokenRef(TypedDict):
    userId: str
    clientId: str
    expiresAt: Instant


class OAuthIdentity(TypedDict):
    id: str
    email: str | None
    name: str


class McpToolDeps(TypedDict):
    db: Db
    draftSecret: str


class McpToolAuth(TypedDict):
    token: NotRequired[str | None]
    userId: NotRequired[str | None]


@dataclass
class McpToolCall:
    tool: str
    command: str
    scopes: list[McpScope]
    role: McpRoleNeed
    send: bool | None = None


class ToolOutcome(TypedDict, total=False):
    ok: str
    isError: str
    rpcError: tuple[int, str]
    playerError: AppError


type McpRoleNeed = Literal["coach", "hitter"]


class GateOpts(TypedDict):
    tool: str
    command: NotRequired[str]
    input: NotRequired[Any]
    scope: Literal["read", "write"]
    roles: list[McpRole]


class DraftInput(TypedDict):
    threadId: str
    body: str


class SendInput(TypedDict):
    draftToken: str
    mentions: NotRequired[list[str]]
    mentionSpans: NotRequired[Any]
    threadId: str
    body: str


class PreapprovalMatch(TypedDict):
    family: Literal["other", "claude", "chatgpt"]
    scopes: list[Literal["read", "write"]]
