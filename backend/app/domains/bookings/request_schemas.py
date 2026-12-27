from __future__ import annotations

from typing import Literal

from app.core.bodies import Body


class Versioned(Body):
    version: str


class AcceptJoin(Body):
    version: str
    allow_over_limit: bool = False


class AdmitWaitlisted(Body):
    version: str | None = None
    allow_over_limit: bool = False


class TakeOffer(Body):
    version: str
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    sent: bool | None = None
    use_credit: bool = False


class CreateLessonRequest(Body):
    coach_provider_id: str | None = None
    slug: str | None = None
    player_id: str
    kind: Literal["private", "hitting"] | None = None
    version: str | None = None
