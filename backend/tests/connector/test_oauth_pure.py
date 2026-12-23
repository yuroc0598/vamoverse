from __future__ import annotations

from app.domains.connector.mcp.oauth import config, request_validate, signed_query
from app.domains.connector.mcp.oauth import sealed as oauth_sealed
from app.domains.connector.mcp.oauth.hosts import is_loopback_host, normalize_ip
from tests.shared._codec import run_table


def _sign_verify(pairs: list[list[str]]) -> bool:
    query = signed_query.sign_oauth_query([(k, v) for k, v in pairs])
    return signed_query.verify_oauth_query(query) is not None


def _tampered(pairs: list[list[str]]) -> bool:
    query = signed_query.sign_oauth_query([(k, v) for k, v in pairs])
    return signed_query.verify_oauth_query(query.replace("scope=read", "scope=write", 1)) is None


def _sealed_roundtrip(secret_text: str) -> bool:
    blob = oauth_sealed.seal("test-secret", secret_text.encode())
    return oauth_sealed.unseal("test-secret", blob).decode() == secret_text


def _parse_pairs(text: str) -> list[list[str]]:
    return [[k, v] for k, v in request_validate.parse_pairs(text)]


CALLS = {
    "normalizeScopes": config.normalize_scopes,
    "encodeComponent": signed_query.encode_component,
    "parsePairs": _parse_pairs,
    "rateBucket": request_validate.rate_bucket,
    "normalizeIp": normalize_ip,
    "isLoopbackHost": is_loopback_host,
    "signVerify": _sign_verify,
    "tampered": _tampered,
    "sealedRoundtrip": _sealed_roundtrip,
}


def test_connector_vectors():
    run_table(CALLS, "connector")
