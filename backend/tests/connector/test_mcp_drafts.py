from app.domains.connector.mcp.drafts import hash_body, sign_draft, verify_draft

SECRET = "test-secret-for-shared-bank"


def test_draft_token_round_trips_a_matching_draft() -> None:
    token = sign_draft(SECRET, {"threadId": "th_1", "userId": "usr_1", "body": "hello"})
    assert "." in token
    verdict = verify_draft(SECRET, token, {"threadId": "th_1", "userId": "usr_1", "body": "hello"})
    assert verdict["ok"] is True
    assert verdict["claim"]["threadId"] == "th_1"
    assert verdict["claim"]["userId"] == "usr_1"
    assert verdict["claim"]["bodyHash"] == hash_body("hello")


def test_draft_token_rejects_tampering_without_throwing() -> None:
    token = sign_draft(SECRET, {"threadId": "th_1", "userId": "usr_1", "body": "hello"})
    assert verify_draft(SECRET, token, {"threadId": "th_1", "userId": "usr_1", "body": "hello!"}) == {
        "ok": False,
        "reason": "mismatch",
    }
    assert verify_draft(SECRET, token, {"threadId": "th_2", "userId": "usr_1", "body": "hello"}) == {
        "ok": False,
        "reason": "mismatch",
    }
    assert verify_draft(SECRET, token, {"threadId": "th_1", "userId": "usr_2", "body": "hello"}) == {
        "ok": False,
        "reason": "mismatch",
    }
    assert verify_draft("other-secret", token, {"threadId": "th_1", "userId": "usr_1", "body": "hello"}) == {
        "ok": False,
        "reason": "bad_signature",
    }
    assert verify_draft(SECRET, "garbage", {"threadId": "th_1", "userId": "usr_1", "body": "hello"}) == {
        "ok": False,
        "reason": "malformed",
    }
    assert verify_draft(SECRET, f"{token}.extra", {"threadId": "th_1", "userId": "usr_1", "body": "hello"}) == {
        "ok": False,
        "reason": "malformed",
    }


def test_draft_token_expires_after_its_ttl() -> None:
    token = sign_draft(SECRET, {"threadId": "th_1", "userId": "usr_1", "body": "hello"}, -1)
    assert verify_draft(SECRET, token, {"threadId": "th_1", "userId": "usr_1", "body": "hello"}) == {
        "ok": False,
        "reason": "expired",
    }


def test_draft_body_hash_is_stable() -> None:
    assert hash_body("hello") == hash_body("hello")
    assert hash_body("hello") != hash_body("hello!")
