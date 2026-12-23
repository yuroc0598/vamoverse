import re
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BeforeValidator, Field, StringConstraints, model_validator

from app.core import clock
from app.core import text as core_text
from app.core.bodies import Body
from app.core.fields import Day, LeftOut, Ntrp, PersonName, Refusal, Utr, Wtn, says
from app.domains.accounts.types import Visibility
from app.shared.wording import USERNAME_COPY

JuniorInterests = Literal["lessons", "groups", "hiring a paid hitter", "casual practice", "camps", "tournaments"]

Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]

_UTR_PROFILE = re.compile(r"\A\d{1,12}\Z", re.ASCII)
UtrProfileId = Annotated[
    str | None, StringConstraints(strip_whitespace=True), says(_UTR_PROFILE.fullmatch, "UTR profile id is the number in your UTR profile link")
]


def _junior_year(year: int) -> int:
    least = clock.now().year - 18
    if year < least:
        raise Refusal(f"The least is {least}.")
    return year


JuniorYear = Annotated[int, AfterValidator(_junior_year), Field(description="The birth year, at most 18 years ago. Give this or birthDate.")]


class Level(Body):
    utr_singles: Annotated[Utr, Field(description="UTR rating, 1 to 16.5. Empty clears it.")] = None
    utr_doubles: Annotated[Utr, Field(description="Doubles UTR, 1 to 16.5. Empty clears it.")] = None
    ntrp: Annotated[Ntrp, Field(description="NTRP rating, 1 to 7 in halves. Empty clears it.")] = None
    wtn: Annotated[Wtn, Field(description="World Tennis Number, 1 to 40. Empty clears it.")] = None
    utr_profile_id: Annotated[UtrProfileId, Field(description="The number in the UTR profile link. Empty clears it.")] = None
    tier: Annotated[Tier | None, Field(description="Red, orange and green ball are for juniors. Only for players without a rating.")] = None


def _consented(value: object) -> object:
    return value if value is True else False


_USERNAME = re.compile(r"\A[a-z0-9._]{3,20}\Z", re.ASCII)


def _username(value: object) -> object:
    if not isinstance(value, str):
        return value
    return core_text.trim(value).removeprefix("@").lower()


Username = Annotated[str, BeforeValidator(_username), says(_USERNAME.fullmatch, USERNAME_COPY["invalid"])]


def _blank(value: object) -> object:
    return (core_text.trim(value) if isinstance(value, str) else value) or None


Goals = Literal["Compete in tournaments", "Join a team", "Get fit", "Meet people to play with"]

AreaText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]


class OnboardingKid(Body):
    display_name: LeftOut[Annotated[PersonName, Field(description="The junior's name. Give this or name.")]] = None
    name: LeftOut[Annotated[PersonName, Field(description="The junior's name. Give this or displayName.")]] = None
    interests: Annotated[
        list[JuniorInterests], Field(max_length=6, description="What the junior wants: lessons, groups, hitting, practice, camps, tournaments.")
    ] = Field(default_factory=list)
    birth_date: LeftOut[Annotated[Day, Field(description="The birth date, like 2015-06-09. Give this or birthYear.")]] = None
    birth_year: LeftOut[JuniorYear] = None
    gender: Annotated[Literal["male", "female", "nonbinary"] | None, Field(description="Empty leaves it unset.")] = None
    level: LeftOut[Annotated[Level, Field(description="The junior's rating or level, if known.")]] = None
    guardian_consent: Annotated[bool, Field(description="Tick to confirm you are their parent or legal guardian.")]


class OnboardingData(Body):
    display_name: Annotated[PersonName, Field(description="Your name, shown to others.")]
    username: LeftOut[Annotated[Username, Field(description="Your @username. Left out, one is made from your name.")]] = None
    adult: Annotated[bool, Field(description="Tick to confirm you are 18 or older.")]
    plays_tennis: Annotated[bool, Field(description="Tick if you play. Then a rating or level is required.")]
    level: LeftOut[Annotated[Level, Field(description="Your rating or level. Required when you play.")]] = None
    goals: Annotated[list[Goals], Field(max_length=4, description="Why you play: tournaments, team, fitness, people. Needs I play.")] = Field(
        default_factory=list
    )
    city: Annotated[Annotated[AreaText, BeforeValidator(_blank)], Field(description="The town you play in.")] | None = None
    books_for_kids: LeftOut[Annotated[bool, Field(description="Tick if you book for your kids. Then add each one below.")]] = False
    kids: Annotated[list[OnboardingKid], Field(max_length=8, description="One per child you book for, each with a guardian tick.")] = Field(
        default_factory=list
    )
    offers_coaching: LeftOut[Annotated[bool, Field(description="Tick if you coach. Takes you to the business setup next.")]] = False
    offers_hitting: LeftOut[Annotated[bool, Field(description="Tick if you offer paid hitting.")]] = False


class PlayerChanges(Body):
    display_name: LeftOut[Annotated[PersonName, Field(description="The name shown to others.")]] = None
    birth_date: Annotated[Day | None, Field(description="The birth date, like 2015-06-09. Juniors need one. Empty clears it for adults.")] = None
    gender: Annotated[Literal["male", "female", "nonbinary"] | None, Field(description="Empty clears it.")] = None
    utr_singles: Annotated[Utr, Field(description="UTR rating, 1 to 16.5. Empty clears it.")] = None
    utr_doubles: Annotated[Utr, Field(description="Doubles UTR, 1 to 16.5. Empty clears it.")] = None
    ntrp: Annotated[Ntrp, Field(description="NTRP rating, 1 to 7 in halves. Empty clears it.")] = None
    wtn: Annotated[Wtn, Field(description="World Tennis Number, 1 to 40. Empty clears it.")] = None
    utr_profile_id: Annotated[UtrProfileId, Field(description="The number in the UTR profile link. Empty clears it.")] = None
    tier: Annotated[Tier | None, Field(description="Red, orange and green ball are for juniors. Only for players without a rating.")] = None


class PrivacyChanges(Body):
    find_by_name: LeftOut[Annotated[Visibility, Field(description="Who can find you by name: everyone, your connections, or no one.")]] = None
    find_by_username: LeftOut[Annotated[Visibility, Field(description="Who can find you by @username.")]] = None
    find_by_phone: LeftOut[Annotated[Visibility, Field(description="Who can find you by phone number.")]] = None
    find_by_email: LeftOut[Annotated[Visibility, Field(description="Who can find you by email.")]] = None


class NewJunior(Body):
    display_name: LeftOut[Annotated[PersonName, Field(description="The junior's name. Give this or name.")]] = None
    name: LeftOut[Annotated[PersonName, Field(description="The junior's name. Give this or displayName.")]] = None
    interests: Annotated[
        list[JuniorInterests], Field(max_length=6, description="What the junior wants: lessons, groups, hitting, practice, camps, tournaments.")
    ] = Field(default_factory=list)
    birth_date: LeftOut[Annotated[Day, Field(description="The birth date, like 2015-06-09. Give this or birthYear.")]] = None
    birth_year: LeftOut[JuniorYear] = None
    gender: Annotated[Literal["male", "female", "nonbinary"] | None, Field(description="Empty leaves it unset.")] = None
    guardian_consent: Annotated[
        bool,
        BeforeValidator(_consented),
        says(lambda v: v is True, "Confirm you’re their parent or legal guardian."),
        Field(description="Tick to confirm you are their parent or legal guardian."),
    ] = False
    level: LeftOut[Annotated[Level, Field(description="The junior's rating or level, if known.")]] = None

    @model_validator(mode="before")
    @classmethod
    def _consent_missing(cls, data: Any) -> Any:
        if isinstance(data, dict):
            data.setdefault("guardianConsent", False)
        return data
