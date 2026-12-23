from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal, NotRequired, TypedDict, Unpack, get_type_hints

from pydantic import TypeAdapter

from app.core.context import Context
from app.core.schemas import Input

type Access = Literal["public", "user", "provider", "admin"]


class NoInput(Input):
    pass


type Handler = Callable[[Context, Any], Awaitable[Any]]


@dataclass(frozen=True)
class Command:
    name: str
    summary: str
    access: Access
    mutates: bool
    run: Handler
    input: TypeAdapter[Any]
    assistant: bool = True
    verified_phone: Literal["exempt", "required"] | None = None
    level_gate: Literal["exempt"] | None = None
    chat_boundary: Literal["web-session", "web-session-if-sent"] | None = None
    pumps_delivery: bool = True
    tags: frozenset[str] = field(default_factory=frozenset)


COMMANDS: dict[str, Command] = {}


class CommandOptions(TypedDict):
    summary: str
    access: Access
    mutates: bool
    assistant: NotRequired[bool]
    verified_phone: NotRequired[Literal["exempt", "required"] | None]
    level_gate: NotRequired[Literal["exempt"] | None]
    chat_boundary: NotRequired[Literal["web-session", "web-session-if-sent"] | None]
    pumps_delivery: NotRequired[bool]
    tags: NotRequired[tuple[str, ...]]


def command(name: str, **options: Unpack[CommandOptions]) -> Callable[[Handler], Handler]:
    def register(run: Handler) -> Handler:
        if name in COMMANDS:
            raise RuntimeError(f"{name} is registered twice")
        hints = get_type_hints(run, include_extras=True)
        adapter = TypeAdapter(hints.get("data", list(hints.values())[1]))
        COMMANDS[name] = Command(
            name,
            options["summary"],
            options["access"],
            options["mutates"],
            run,
            adapter,
            options.get("assistant", True),
            options.get("verified_phone"),
            options.get("level_gate"),
            options.get("chat_boundary"),
            options.get("pumps_delivery", True),
            frozenset(options.get("tags", ())),
        )
        return run

    return register


def get_command(name: str) -> Command | None:
    return COMMANDS.get(name)
