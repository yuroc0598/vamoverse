from starlette.requests import Request

from app.api.session import bearer_token


def made(authorization: str | None) -> Request:
    headers = [] if authorization is None else [(b"authorization", authorization.encode())]
    return Request({"type": "http", "headers": headers})


def test_bearer_token_reads_the_scheme_case_insensitively() -> None:
    assert bearer_token(made("Bearer abc.def")) == "abc.def"
    assert bearer_token(made("bearer abc.def")) == "abc.def"
    assert bearer_token(made("BEARER abc.def")) == "abc.def"


def test_bearer_token_refuses_anything_but_bearer() -> None:
    assert bearer_token(made(None)) is None
    assert bearer_token(made("Basic abc.def")) is None
    assert bearer_token(made("Bearer")) == ""
    assert bearer_token(made("Bearer  abc")) == "abc"
    assert bearer_token(made("Token abc")) is None
