import json
from datetime import UTC, datetime
from typing import Any

from app.core import json as codec
from app.core import settings
from app.domains.connector.mcp.oauth import sealed


def _normalize_values(values: Any) -> list[str] | None:
    if not isinstance(values, list) or not values:
        return None
    return sorted(set(values))


def same_replay(left: Any, right: Any) -> bool:
    left_n = _normalize_values(left)
    right_n = _normalize_values(right)
    if left_n is None or right_n is None:
        return left_n is None and right_n is None
    return left_n == right_n


def valid_replay(replay: Any) -> dict[str, Any] | None:
    if not isinstance(replay, dict):
        return None
    request = replay.get("request")
    response = replay.get("response")
    if not isinstance(request, dict) or not isinstance(response, dict):
        return None
    scopes = request.get("effectiveScopes")
    if not isinstance(scopes, list) or not all(isinstance(item, str) for item in scopes):
        return None
    resources = request.get("requestedResources")
    if resources is not None and (not isinstance(resources, list) or not all(isinstance(item, str) for item in resources)):
        return None
    if request.get("confirmation") is not None:
        return None
    if not isinstance(response.get("access_token"), str):
        return None
    if not isinstance(response.get("expires_in"), (int, float)) or not isinstance(response.get("expires_at"), (int, float)):
        return None
    if response.get("token_type") not in ("Bearer", "DPoP"):
        return None
    if not isinstance(response.get("scope"), str):
        return None
    if response.get("refresh_token") is not None and not isinstance(response.get("refresh_token"), str):
        return None
    if response.get("id_token") is not None and not isinstance(response.get("id_token"), str):
        return None
    return replay


def replay_request(effective_scopes: list[str], resources: list[str] | None) -> dict[str, Any]:
    request: dict[str, Any] = {"effectiveScopes": sorted(set(effective_scopes))}
    if resources:
        request["requestedResources"] = sorted(set(resources))
    return request


def normalize_auth_time(value: Any) -> datetime | None:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value) / 1000, tz=UTC)
        except (ValueError, OverflowError):
            return None
    if isinstance(value, str):
        try:
            return datetime.fromtimestamp(float(value) / 1000, tz=UTC)
        except (TypeError, ValueError, OverflowError):
            pass
        try:
            parsed = datetime.fromisoformat(value)
            return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
        except ValueError:
            return None
    return None


def seal_replay(payload: dict[str, Any]) -> str:
    return sealed.seal(settings.secret("AUTH_SECRET"), codec.text(payload).encode("utf-8")).hex()


def open_replay(stored: str) -> dict[str, Any] | None:
    try:
        return json.loads(sealed.unseal(settings.secret("AUTH_SECRET"), bytes.fromhex(stored)).decode("utf-8"))
    except Exception:
        return None


def resource_list(value: Any) -> list[str] | None:
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        items = [item for item in value if isinstance(item, str)]
        return items or None
    return None
