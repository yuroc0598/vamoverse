import re
from typing import Annotated, Any, ClassVar, Literal

from pydantic import BeforeValidator, Field, StringConstraints, model_validator

from app.core.bodies import Body
from app.core.fields import EMAIL, LeftOut, PersonName, Refusal, says
from app.core.text import trim
from app.domains.accounts.family_schemas import Level
from app.shared.time import is_valid_time_zone
from app.shared.wording import ME_TABS_COPY, USERNAME_COPY

Stripped = Annotated[str, BeforeValidator(lambda value: trim(value) if isinstance(value, str) else value)]

ShortPhone = Annotated[str, StringConstraints(strip_whitespace=True, max_length=32), says(lambda phone: len(phone) >= 1, "Enter your mobile number.")]

BarePhone = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)]

SixDigitCode = Annotated[
    Stripped,
    Field(description="The 6-digit code texted to you."),
    says(lambda code: re.fullmatch(r"\d{6}", code, re.ASCII) is not None, "Enter the 6-digit code."),
]

SmallPassword = Annotated[str, StringConstraints(max_length=200)]

DeviceToken = Annotated[
    str,
    BeforeValidator(lambda value: trim(value).lower() if isinstance(value, str) else value),
    says(lambda token: token is None or re.fullmatch(r"[0-9a-f]{64,200}", token, re.ASCII) is not None, "That isn’t a device token."),
]


class StartSignIn(Body):
    phone: ShortPhone


class SendSignInCode(Body):
    phone: ShortPhone
    purpose: Literal["signIn", "resetPassword"]


class VerifySignInCode(Body):
    phone: BarePhone
    code: SixDigitCode


class SendCode(Body):
    phone: ShortPhone
    intent: Literal["signUp", "signIn", "resetPassword"]


class VerifyCode(Body):
    phone: BarePhone
    code: SixDigitCode
    intent: Literal["signUp", "signIn", "resetPassword"]


class CompleteSignUp(Body):
    completion_token: Annotated[str, StringConstraints(min_length=20, max_length=600)]
    display_name: PersonName
    password: SmallPassword


class CompletePasswordReset(Body):
    password: SmallPassword


class SignIn(Body):
    phone: BarePhone
    password: Annotated[str, StringConstraints(max_length=200), says(lambda password: len(password) >= 1, "Enter your password.")]


class RefreshSession(Body):
    refresh_token: Annotated[str, StringConstraints(min_length=1, max_length=4000)]


class SignOut(Body):
    token: Annotated[str | None, StringConstraints(max_length=4000), Field(description="Session token to sign out, or leave out for this session.")] = None
    device_token: Annotated[str | None, StringConstraints(max_length=256), Field(description="The phone's push token, to stop its notifications too.")] = None


class SignOutProofWanted(Body):
    device_token: DeviceToken | None = None


class SignOutWithProof(Body):
    proof: Annotated[str, StringConstraints(max_length=200)]


Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]

UsernameInput = Annotated[
    str,
    BeforeValidator(lambda value: trim(value).removeprefix("@").lower() if isinstance(value, str) else value),
    says(lambda name: re.fullmatch(r"[a-z0-9._]{3,20}", name, re.ASCII) is not None, USERNAME_COPY["invalid"]),
]


def _email_in(value: Any) -> Any:
    if value is None:
        return None
    if not isinstance(value, str):
        raise Refusal("Enter a valid email.")
    return value


EmailStr = Annotated[
    str,
    BeforeValidator(_email_in),
    says(lambda email: email is None or re.fullmatch(EMAIL, email) is not None, "Enter a valid email."),
    says(lambda email: email is None or len(email) <= 200, "Enter a valid email."),
]
EmailInput = EmailStr | None

ZoneStr = Annotated[
    str,
    StringConstraints(max_length=64),
    says(lambda zone: is_valid_time_zone(zone), ME_TABS_COPY["badTimeZone"]),
]
ZoneInput = ZoneStr | None


class AccountChanges(Body):
    display_name: LeftOut[PersonName] = None
    username: LeftOut[UsernameInput] = None
    notify_email: LeftOut[bool] = None
    notify_sms: LeftOut[bool] = None
    notify_push: LeftOut[bool] = None
    email: EmailInput = None
    timezone: ZoneInput = None
    find_visibility: LeftOut[Literal["everyone", "connections", "none"]] = None
    show_name_in_new_groups: LeftOut[bool] = None
    city: Annotated[
        str | None,
        BeforeValidator(lambda value: (None if not trim(value) else trim(value)) if isinstance(value, str) else value),
        says(lambda city: city is None or len(city) <= 80, "Use at most 80 characters."),
    ] = None
    about_me: Annotated[str, StringConstraints(max_length=10000)] | None = None


class MyLevel(Body):
    plays_tennis: bool
    level: LeftOut[Annotated[Level, Field(description="Your rating or level. Required when you play.")]] = None


class SetPasswordBody(Body):
    password: SmallPassword
    current_password: Annotated[str, StringConstraints(max_length=200)] | None = None


def _delete_confirmed(value: Any) -> Any:
    if value != "DELETE":
        raise Refusal("Type DELETE to confirm")
    return value


class DeleteAccountBody(Body):
    confirm: Annotated[Literal["DELETE"], BeforeValidator(_delete_confirmed)]
    proof: Annotated[str | None, Field(description="The proof from the texted code.")] = None

    @model_validator(mode="before")
    @classmethod
    def _confirm_required(cls, data: Any) -> Any:
        if isinstance(data, dict):
            data.setdefault("confirm", None)
        return data


class SuggestUsernameBody(Body):
    name: PersonName


class PasswordProofBody(Body):
    current_password: Annotated[str, StringConstraints(max_length=200)]


class PasswordCodeBody(Body):
    code: SixDigitCode


class ChangePasswordBody(Body):
    proof: Annotated[str, StringConstraints(max_length=200)]
    password: SmallPassword


class PhoneBody(Body):
    phone: Annotated[str, StringConstraints(max_length=40)]


class ShareTextBody(Body):
    phone: Annotated[str, StringConstraints(max_length=40)]


class VisibilityBody(Body):
    model_config: ClassVar = {"extra": "forbid"}

    aboutMe: bool | None = None
    city: bool | None = None
    rating: bool | None = None
    followCounts: bool | None = None
    prices: bool | None = None
    homeCourts: bool | None = None
    credentials: bool | None = None
    openClasses: bool | None = None
    family: bool | None = None


class StartPhoneChangeBody(Body):
    phone: Annotated[str, StringConstraints(max_length=40)]
    current_password: Annotated[str, StringConstraints(max_length=200)] | None = None


class VerifyPhoneChangeBody(Body):
    phone: Annotated[str, StringConstraints(max_length=40)]
    code: SixDigitCode
