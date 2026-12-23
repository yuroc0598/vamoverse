from typing import Literal, TypedDict


class PhotoFile(TypedDict):
    bytes: bytes
    contentType: str
    protectedKid: bool


class PhotoTarget(TypedDict):
    table: Literal["users", "players"]
    id: str
    playerId: str | None


class PhotoResult(TypedDict):
    photoUrl: str | None
