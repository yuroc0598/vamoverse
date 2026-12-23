import pytest

from app.core.errors import AppError
from app.core.paging import PageRequest, unpack


def _next(page: PageRequest, cursor: str | None) -> PageRequest:
    assert cursor is not None
    return PageRequest(page.limit, page.scope, unpack(cursor, page.scope))


def test_every_row_comes_once() -> None:
    page, seen = PageRequest(2, "letters"), ""
    while True:
        rows, cursor = page.cut("abcde", str)
        seen += "".join(rows)
        if cursor is None:
            break
        page = _next(page, cursor)
    assert seen == "abcde"


def test_new_and_removed_rows_do_not_shift_the_next_page() -> None:
    first = PageRequest(2, "letters")
    rows, cursor = first.cut("abcde", str)
    assert rows == ["a", "b"]
    assert _next(first, cursor).cut("xabcde", str)[0] == ["c", "d"]
    assert _next(first, cursor).cut("acde", str)[0] == ["c", "d"]


def test_a_list_that_lost_the_whole_page_starts_again() -> None:
    first = PageRequest(2, "letters")
    _, cursor = first.cut("abcde", str)
    with pytest.raises(AppError) as refused:
        _next(first, cursor).cut("cde", str)
    assert refused.value.reason == "invalid_cursor"
    assert _next(first, cursor).cut("", str) == ([], None)


def test_two_lists_in_one_answer_end_at_different_pages() -> None:
    page = PageRequest(2, "search")
    few, after_few = page.part("ab", str, None)
    many, after_many = page.part("vwxyz", str, None)
    assert (few, after_few, many) == (["a", "b"], [], ["v", "w"])
    assert page.part("ab", str, after_few) == ([], [])
    assert page.part("vwxyz", str, after_many)[0] == ["x", "y"]
