from typing import Literal, TypedDict


class Device(TypedDict):
    token: str
    environment: Literal["production", "sandbox"]
