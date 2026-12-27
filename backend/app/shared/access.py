from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.errors import fail
from app.shared.wording import ERROR_REASONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def need_account(actor: Actor) -> Actor:
    if actor.get("resettingPassword"):
        raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})
    return actor


def need_verified(actor: Actor) -> Actor:
    need_account(actor)
    if not actor["phoneVerified"]:
        raise fail.forbidden(ERROR_REASONS["phone_not_verified"], {"reason": "phone_not_verified"})
    return actor


def need_user(actor: Actor) -> Actor:
    need_verified(actor)
    if actor["next"] != "done":
        raise fail.forbidden(ERROR_REASONS["setup_required"], {"reason": "setup_required"})
    if actor["needsRatingOrTier"] and not actor["setupOpen"]:
        raise fail.forbidden(ERROR_REASONS["level_required"], {"reason": "level_required"})
    return actor


def need_coach(actor: Actor) -> str:
    need_user(actor)
    if not actor["providerId"]:
        raise fail.forbidden("Set up your coaching or hitting profile first.")
    return actor["providerId"]


def need_admin(actor: Actor) -> Actor:
    need_user(actor)
    if not actor["isAdmin"]:
        raise fail.forbidden()
    return actor
