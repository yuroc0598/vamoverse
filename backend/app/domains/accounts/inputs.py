from datetime import date
from typing import Annotated, Any, Literal

from pydantic import Field, model_validator

from app.core.fields import EMAIL
from app.core.schemas import (
    Always,
    Input,
    IsoDate,
    Items,
    NtrpRating,
    Num,
    OnError,
    Opt,
    PersonName,
    Text,
    UtrRating,
    WtnRating,
    Yes,
    blank_to_none,
    change,
    maximum,
    minimum,
    pattern,
    rule,
    trim,
    whole,
)
from app.domains.calendar.service.list import valid_time_zone
from app.shared.wording import ME_TABS_COPY, USERNAME_COPY


def _valid_zone(value: str) -> bool:
    return valid_time_zone(value) is not None


JuniorInterests = Literal["lessons", "groups", "hiring a paid hitter", "casual practice", "camps", "tournaments"]

Goals = Literal["Compete in tournaments", "Join a team", "Get fit", "Meet people to play with"]

Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]

UsernameInput = Annotated[str, Text(trim, change(lambda v: v.removeprefix("@").lower()), pattern(r"\A[a-z0-9._]{3,20}\Z", USERNAME_COPY["invalid"]))]

DeviceToken = Annotated[str, Text(trim, change(str.lower), pattern(r"\A[0-9a-f]{64,200}\Z", "That isn’t a device token."))]

PhoneShort = Annotated[str, Text(trim, minimum(1, "Enter your mobile number."), maximum(32))]

PhoneBare = Annotated[str, Text(trim, minimum(1), maximum(32))]

CodeField = Annotated[str, Text(trim, pattern(r"\A\d{6}\Z", "Enter the 6-digit code."))]

UtrProfileId = Annotated[str | None, Text(trim, pattern(r"\A\d{1,12}\Z", "UTR profile id is the number in your UTR profile link"))]


class LevelInput(Input):
    utr_singles: UtrRating = None
    utr_doubles: UtrRating = None
    ntrp: NtrpRating = None
    wtn: WtnRating = None
    utr_profile_id: UtrProfileId = None
    tier: Tier | None = None


class PlayerUpdateInput(Input):
    player_id: str
    display_name: Opt[PersonName] = None
    birth_date: IsoDate | None = None
    gender: Literal["male", "female", "nonbinary"] | None = None
    utr_singles: UtrRating = None
    utr_doubles: UtrRating = None
    ntrp: NtrpRating = None
    wtn: WtnRating = None
    utr_profile_id: UtrProfileId = None
    tier: Tier | None = None


class AddJuniorInput(Input):
    display_name: Opt[PersonName] = None
    name: Opt[PersonName] = None
    interests: Annotated[list[JuniorInterests], Items(maximum(6)), Always()] = Field(default_factory=list)
    birth_date: Opt[IsoDate] = None
    birth_year: Opt[Annotated[int, Num(whole, minimum(date.today().year - 17), maximum(date.today().year - 1))]] = None
    gender: Literal["male", "female", "nonbinary"] | None = None
    guardian_consent: Annotated[Yes, OnError("Confirm you’re their parent or legal guardian.")]

    @model_validator(mode="before")
    @classmethod
    def _consent_missing(cls, data: Any) -> Any:
        if isinstance(data, dict) and "guardianConsent" not in data:
            data["guardianConsent"] = False
        return data

    level: Opt[LevelInput] = None


class OnboardingKid(Input):
    display_name: Opt[PersonName] = None
    name: Opt[PersonName] = None
    interests: Annotated[list[JuniorInterests], Items(maximum(6)), Always()] = Field(default_factory=list)
    birth_date: Opt[IsoDate] = None
    birth_year: Opt[Annotated[int, Num(whole, minimum(date.today().year - 17), maximum(date.today().year - 1))]] = None
    gender: Literal["male", "female", "nonbinary"] | None = None
    level: Opt[LevelInput] = None
    guardian_consent: bool


class AccountGet(Input):
    chat_boundary: Any = None


class AccountUpdate(Input):
    chat_boundary: Any = None
    display_name: Opt[PersonName] = None
    username: Opt[UsernameInput] = None
    notify_email: Opt[bool] = None
    notify_sms: Opt[bool] = None
    notify_push: Opt[bool] = None
    email: Annotated[str | None, Text(pattern(EMAIL, "Enter a valid email."), maximum(200, "Enter a valid email."), error="Enter a valid email.")] = None
    timezone: Annotated[str | None, Text(maximum(64), rule(_valid_zone, ME_TABS_COPY["badTimeZone"]))] = None
    find_visibility: Opt[Literal["everyone", "connections", "none"]] = None
    show_name_in_new_groups: Opt[bool] = None
    city: Annotated[str | None, Text(trim, maximum(80), blank_to_none, always=False)] = None
    about_me: Annotated[str | None, Text(maximum(10_000))] = None


class PrivacySet(Input):
    find_by_name: Opt[Literal["everyone", "connections", "none"]] = None
    find_by_username: Opt[Literal["everyone", "connections", "none"]] = None
    find_by_phone: Opt[Literal["everyone", "connections", "none"]] = None
    find_by_email: Opt[Literal["everyone", "connections", "none"]] = None


class SuggestUsername(Input):
    name: PersonName


class OnboardingComplete(Input):
    display_name: PersonName
    username: Opt[UsernameInput] = None
    adult: bool
    plays_tennis: bool
    level: Opt[LevelInput] = None
    goals: Annotated[list[Goals], Items(maximum(4)), Always()] = Field(default_factory=list)
    city: Annotated[str | None, Text(trim, maximum(80), blank_to_none, always=False)] = None
    books_for_kids: bool = False
    kids: Annotated[list[OnboardingKid], Items(maximum(8)), Always()] = Field(default_factory=list)
    offers_coaching: bool = False
    offers_hitting: bool = False


class TierOptions(Input):
    player_id: Opt[str] = None
    junior: Opt[bool] = None


class RemoveJunior(Input):
    player_id: str


class AuthStart(Input):
    phone: PhoneShort


class AuthSendCode(Input):
    phone: PhoneShort
    purpose: Literal["signIn", "resetPassword"]


class AuthVerifyCode(Input):
    phone: PhoneBare
    code: CodeField


class AuthSendIntent(Input):
    phone: PhoneShort
    intent: Literal["signUp", "signIn", "resetPassword"]


class AuthVerifyIntent(Input):
    phone: PhoneBare
    code: CodeField
    intent: Literal["signUp", "signIn", "resetPassword"]


class CompleteSignUp(Input):
    completion_token: Annotated[str, Text(minimum(20), maximum(600))]
    display_name: PersonName
    password: Annotated[str, Text(maximum(200))]


class CompleteReset(Input):
    password: Annotated[str, Text(maximum(200))]


class SignIn(Input):
    phone: PhoneBare
    password: Annotated[str, Text(minimum(1, "Enter your password."), maximum(200))]


class Refresh(Input):
    refresh_token: Annotated[str, Text(minimum(1), maximum(4000))]


class SignOut(Input):
    token: Annotated[str | None, Text(maximum(4000))] = None
    device_token: Annotated[str | None, Text(maximum(256))] = None


class SignOutProofIn(Input):
    device_token: DeviceToken | None = None


class SignOutWithProof(Input):
    proof: Annotated[str, Text(maximum(200))]


class SetPassword(Input):
    password: Annotated[str, Text(maximum(200))]
    current_password: Annotated[str | None, Text(maximum(200))] = None
    chat_boundary: Any = None


class SetLevel(Input):
    plays_tennis: bool
    level: Opt[LevelInput] = None


class DeleteAccount(Input):
    confirm: Annotated[Literal["DELETE"], OnError("Type DELETE to confirm")]

    @model_validator(mode="before")
    @classmethod
    def _confirm_missing(cls, data: Any) -> Any:
        if isinstance(data, dict) and "confirm" not in data:
            data["confirm"] = None
        return data


class PasswordProofIn(Input):
    current_password: Annotated[str, Text(maximum(200))]


class PasswordCodeVerifyIn(Input):
    code: CodeField


class ChangePasswordIn(Input):
    proof: Annotated[str, Text(maximum(100))]
    password: Annotated[str, Text(maximum(200))]


class ChangePhoneStart(Input):
    phone: Annotated[str, Text(maximum(40))]
    current_password: Annotated[str | None, Text(maximum(200))] = None


class ChangePhoneResend(Input):
    phone: Annotated[str, Text(maximum(40))]


class ChangePhoneVerify(Input):
    phone: Annotated[str, Text(maximum(40))]
    code: Annotated[str, Text(trim, pattern(r"\A\d{6}\Z"))]
