from typing import Annotated, Any, Literal

from pydantic import Field, GetCoreSchemaHandler, TypeAdapter, ValidationError
from pydantic_core import CoreSchema, core_schema

from app.core.issues import issues_of, refuse_all, refuse_type
from app.core.schemas import Input, Items, OnError, Opt, PersonName, Text, Yes, maximum, minimum


class WaiverConsent(Input):
    waiver_id: str
    signature_name: PersonName
    agree: Annotated[Yes, OnError("Agree to the waiver to sign up"), Field(default=None, validate_default=True)]


class RegisterEntry(Input):
    player_id: str
    option_id: str
    partner_code: Annotated[str | None, Text(minimum(1), maximum(32))] = None
    looking_for_partner: bool | None = None


class PartnerInviteCode(Input):
    invite_code: Annotated[str, Text(minimum(1), maximum(32))]


class PartnerLooking(Input):
    looking_for_partner: Yes


_invite_code_adapter = TypeAdapter(PartnerInviteCode)


class PartnerUnion:
    def __get_pydantic_core_schema__(self, source: Any, handler: GetCoreSchemaHandler) -> CoreSchema:
        inner = handler(source)

        def run(value: Any, call: Any) -> Any:
            try:
                return call(value)
            except ValidationError:
                if not isinstance(value, dict) or not isinstance(value.get("inviteCode"), str):
                    refuse_type()
            try:
                return _invite_code_adapter.validate_python(value)
            except ValidationError as error:
                refuse_all(issues_of(error, value))

        return core_schema.no_info_wrap_validator_function(run, inner)


class EventRegister(Input):
    event_id: str
    entries: Opt[Annotated[list[RegisterEntry], Items(minimum(1), maximum(6))]] = None
    option_id: Opt[str] = None
    player_id: Opt[str] = None
    photo_consent: bool
    waiver: WaiverConsent | None = None
    partner: Annotated[PartnerInviteCode | PartnerLooking | None, PartnerUnion()] = None
    method: Literal["card", "venmo", "zelle", "cash"] | None = None
    request_id: Opt[Annotated[str, Text(minimum(8), maximum(64))]] = None
