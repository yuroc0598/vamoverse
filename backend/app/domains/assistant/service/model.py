from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import settings
from app.core.errors import fail

if TYPE_CHECKING:
    from anthropic import AsyncAnthropic

    from app.domains.assistant.types import ModelClient

ASSISTANT_MODEL = "claude-opus-5-5"

_sdk: AsyncAnthropic | None = None


async def _create(request: dict[str, Any]) -> Any:
    from anthropic import AsyncAnthropic

    global _sdk
    sdk = _sdk
    if sdk is None:
        sdk = _sdk = AsyncAnthropic()
    return await sdk.beta.messages.create(
        **request,
        model=ASSISTANT_MODEL,
        max_tokens=16000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )


_real: ModelClient = {"create": _create}
_override: ModelClient | None = None


def set_model_client(client: ModelClient | None) -> None:
    global _override
    _override = client


def model_client() -> ModelClient:
    if _override is not None:
        return _override
    if not settings.ai_enabled():
        raise fail.unavailable("The assistant isn’t set up on this server.")
    return _real
