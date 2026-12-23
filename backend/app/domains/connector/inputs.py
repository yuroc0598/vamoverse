from typing import Annotated, Literal

from app.core.schemas import Input, Items, maximum, minimum


class ConnectAllow(Input):
    client_key: Literal["claude", "chatgpt", "other"]
    scopes: Annotated[list[Literal["read", "write"]], Items(minimum(1), maximum(2))]


class ConnectUpdateScopes(Input):
    client_id: str
    scopes: Annotated[list[Literal["read", "write"]], Items(minimum(1))]


class ConnectRevoke(Input):
    client_id: str


class ConnectEmpty(Input):
    pass
