from collections.abc import Iterable

from app.core.text import split_words


def first_name(name: str) -> str:
    words = split_words(name)
    return words[0] if words else name


def each_person(people: Iterable[tuple[str | None, str | None]]) -> list[str]:
    return list({who or name: name or "" for who, name in people}.values())


def twin_name(full: str, username: str | None, show: bool) -> str:
    if show and username:
        return f"{full} (@{username})"
    return first_name(full)
