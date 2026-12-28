from app.domains.connector.service.preapprovals import family_for_redirect_uri


def test_family_for_redirect_uri() -> None:
    assert family_for_redirect_uri("https://claude.ai/x") == "claude"
    assert family_for_redirect_uri("https://CHATGPT.COM/a/b") == "chatgpt"
    assert family_for_redirect_uri("http://claude.ai:443/x") == "claude"
    assert family_for_redirect_uri("https://chatgpt.com.evil.com/") is None
    assert family_for_redirect_uri("claude.ai/x") is None
    assert family_for_redirect_uri("") is None
    assert family_for_redirect_uri("https://other.ai/") is None
