from app.core.text import split_words


def first_name(name: str) -> str:
    words = split_words(name)
    return words[0] if words else name
