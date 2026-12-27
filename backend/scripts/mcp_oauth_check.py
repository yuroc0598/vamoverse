"""69/250: Claude connector check against the local app. Standard library only.

69: registers a client called "Claude (test)" and prints the address with the
permissions. Open it as Maya and stop before Allow.
250: after Allow, paste the callback address. The script trades the code for a
token, makes one harmless read call (tools/list, works), then waits for you to
Disconnect the client in the app and repeats the call (must be refused).

Run the app locally first, then: python3 mcp_oauth_check.py [--base URL]
"""

import argparse
import base64
import hashlib
import json
import secrets
import urllib.parse
import urllib.request
from urllib.error import HTTPError

REDIRECT_URI = "https://client.example.com/callback"
CLIENT_NAME = "Claude (test)"
SCOPES = "read"


def call(method: str, url: str, body: bytes | None = None, headers: dict[str, str] | None = None) -> tuple[int, bytes]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req) as res:
            return res.status, res.read()
    except HTTPError as err:
        return err.code, err.read()


def fail(step: str, status: int, body: bytes) -> int:
    print(f"FAIL [{step}]: HTTP {status}: {body[:300].decode('utf-8', errors='replace')}")
    return 1


def main() -> int:
    args = argparse.ArgumentParser(description="69/250 connector check")
    args.add_argument("--base", default="http://localhost:3000", help="Local app origin (loopback only)")
    base = args.parse_args().base.rstrip("/")
    host = urllib.parse.urlparse(base).hostname or ""
    if host not in ("localhost", "127.0.0.1", "::1"):
        print(f"FAIL [base]: loopback only, got {host or base}")
        return 1

    status, body = call(
        "POST",
        f"{base}/api/oauth/oauth2/register",
        json.dumps(
            {
                "redirect_uris": [REDIRECT_URI],
                "client_name": CLIENT_NAME,
                "application_type": "web",
                "token_endpoint_auth_method": "none",
            }
        ).encode(),
        {"Content-Type": "application/json"},
    )
    if status != 201:
        return fail("register", status, body)
    try:
        client_id = json.loads(body)["client_id"]
    except (ValueError, KeyError):
        return fail("register", status, body)
    print(f"69: registered {CLIENT_NAME} as {client_id}")

    verifier = secrets.token_urlsafe(32)
    challenge = hashlib.sha256(verifier.encode()).digest()
    challenge_b64 = base64.urlsafe_b64encode(challenge).rstrip(b"=").decode()
    state = secrets.token_urlsafe(16)
    query = urllib.parse.urlencode(
        {
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": REDIRECT_URI,
            "scope": SCOPES,
            "state": state,
            "code_challenge": challenge_b64,
            "code_challenge_method": "S256",
        }
    )
    print(f"69: open as Maya and stop before Allow:\n{base}/api/oauth/oauth2/authorize?{query}\npermissions: {SCOPES}")
    try:
        callback = input("250: after Allow, paste the full callback address here:\n").strip()
    except EOFError:
        print("FAIL [callback]: no input")
        return 1
    parts = urllib.parse.urlparse(callback)
    params = urllib.parse.parse_qs(parts.query)
    code = (params.get("code") or [None])[0]
    returned_state = (params.get("state") or [None])[0]
    if not code:
        print(f"FAIL [callback]: no code in {callback[:120]}")
        return 1
    if returned_state != state:
        print("FAIL [callback]: state mismatch")
        return 1

    status, body = call(
        "POST",
        f"{base}/api/oauth/oauth2/token",
        urllib.parse.urlencode(
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": REDIRECT_URI,
                "client_id": client_id,
                "code_verifier": verifier,
            }
        ).encode(),
        {"Content-Type": "application/x-www-form-urlencoded"},
    )
    if status != 200:
        return fail("token", status, body)
    try:
        token = json.loads(body)["access_token"]
    except (ValueError, KeyError):
        return fail("token", status, body)

    def harmless() -> tuple[int, bytes]:
        return call(
            "POST",
            f"{base}/api/mcp",
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}).encode(),
            {"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        )

    status, body = harmless()
    if status != 200:
        return fail("tools/list", status, body)
    print("250: tools/list works")
    try:
        input(f"250: Disconnect {CLIENT_NAME} in the app (Me > AI agents), then press Enter:\n")
    except EOFError:
        print("FAIL [disconnect]: no input")
        return 1
    status, body = harmless()
    if status == 200:
        return fail("tools/list after Disconnect", status, body)
    print(f"250: tools/list refused after Disconnect (HTTP {status}): PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
