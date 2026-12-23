from typing import Annotated, Literal

from pydantic import Field

from app.core.bodies import Body


class AgentAllow(Body):
    client_key: Literal["claude", "chatgpt", "other"]
    scopes: Annotated[list[Literal["read", "write"]], Field(min_length=1, max_length=2)]


class AgentLevel(Body):
    scopes: Annotated[list[Literal["read", "write"]], Field(min_length=1)]
