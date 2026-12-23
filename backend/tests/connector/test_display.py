from app.domains.connector.service.display import client_display_for
from app.domains.connector.service.preapprovals import client_name_allowed, family_for_redirect_uri


def test_family_for_redirect_uri() -> None:
    assert family_for_redirect_uri("https://claude.ai/x") == "claude"
    assert family_for_redirect_uri("https://CHATGPT.COM/a/b") == "chatgpt"
    assert family_for_redirect_uri("http://claude.ai:443/x") == "claude"
    assert family_for_redirect_uri("https://chatgpt.com.evil.com/") is None
    assert family_for_redirect_uri("claude.ai/x") is None
    assert family_for_redirect_uri("") is None
    assert family_for_redirect_uri("https://other.ai/") is None


def test_client_name_allowed() -> None:
    assert client_name_allowed("Claude app", ["https://claude.ai/x"]) is True
    assert client_name_allowed("claude", ["https://a.com", "https://claude.ai/x"]) is False
    assert client_name_allowed("ChatGPT clone", ["https://chatgpt.com/x"]) is True
    assert client_name_allowed("Anthropic!", []) is False
    assert client_name_allowed(None, []) is True
    assert client_name_allowed("  openai x  ", ["https://chatgpt.com/a", "https://chatgpt.com/b"]) is True
    assert client_name_allowed("My App", None) is True


def test_client_display_for() -> None:
    assert client_display_for("Claude", ["https://claude.ai/api/mcp/auth_callback"]) == {
        "name": "Claude",
        "verified": True,
        "hosts": ["claude.ai"],
    }
    assert client_display_for("X", ["https://evil.com/cb", "https://claude.ai/x"]) == {
        "name": "evil.com, claude.ai",
        "verified": False,
        "hosts": ["evil.com", "claude.ai"],
    }
    assert client_display_for("X", ["notaurl", "https://a.com/1", "https://a.com/2"]) == {
        "name": "a.com",
        "verified": False,
        "hosts": ["a.com"],
    }
    assert client_display_for("Solo", []) == {"name": "Solo", "verified": False, "hosts": []}
    assert client_display_for("Mix", ["https://chatgpt.com/a", "https://chatgpt.com/b"]) == {
        "name": "Mix",
        "verified": True,
        "hosts": ["chatgpt.com"],
    }
