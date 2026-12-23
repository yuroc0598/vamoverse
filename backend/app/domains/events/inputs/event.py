from typing import Annotated, Literal

from pydantic import Field

from app.core.schemas import (
    Always,
    Input,
    IsoDate,
    IsoInstant,
    Items,
    Num,
    Opt,
    Price,
    Text,
    WallTime,
    blank_to_none,
    change,
    distinct,
    maximum,
    minimum,
    sorted_distinct,
    trim,
    whole,
)
from app.domains.events.schemas import MAX_DAYS
from app.domains.progress.inputs import SkillList

MAX_EVENT_CAPACITY = 500

MAX_OPTIONS = 10


type Tier = Literal["red_ball", "orange_ball", "green_ball", "new", "beginner", "advanced_beginner", "intermediate", "advanced"]

type PayMethod = Literal["card", "venmo", "zelle", "cash"]


class LevelInput(Input):
    system: Annotated[Literal["utr", "ntrp", "wtn"] | None, Always()] = None
    min: Annotated[float | None, Num(), Always()] = None
    max: Annotated[float | None, Num(), Always()] = None
    tiers: Annotated[list[Tier] | None, Items(maximum(8), distinct, always=True)] = None
    require_linked_rating: Opt[bool] = False


class DivisionInput(Input):
    format: Literal["singles", "doubles"]
    gender: Literal["boys", "girls", "men", "women", "mixed", "open"]
    age_min: Annotated[int | None, Num(whole, minimum(3), maximum(99)), Always()] = None
    age_max: Annotated[int | None, Num(whole, minimum(3), maximum(99)), Always()] = None
    level: Annotated[LevelInput | None, Always()] = None


class OptionInput(Input):
    id: Opt[str] = None
    label: Annotated[str, Text(trim, minimum(1), maximum(80))]
    price_cents: Price
    early_price_cents: Annotated[Price | None, Always()] = None
    early_until: Annotated[IsoDate | None, Always()] = None
    dates: Annotated[list[IsoDate] | None, Items(maximum(MAX_DAYS), sorted_distinct, always=True)] = None
    capacity: Annotated[int | None, Num(whole, minimum(1), maximum(MAX_EVENT_CAPACITY)), Always()] = None
    division: Annotated[DivisionInput | None, Always()] = None


class ScheduleInput(Input):
    start_date: IsoDate
    end_date: IsoDate
    weekdays: Annotated[list[Annotated[int, Num(whole, minimum(0), maximum(6))]] | None, Items(maximum(7), distinct, always=True)] = None
    start_time: WallTime
    end_time: WallTime


class RefundInput(Input):
    full_refund_days_before: Annotated[int, Num(whole, minimum(0), maximum(60))]
    late_refund_pct: Annotated[int, Num(whole, minimum(0), maximum(100))]


class PricingFullInput(Input):
    mode: Literal["full"]
    price_cents: Price


class PricingPerDayInput(Input):
    mode: Literal["per_day"]
    price_per_day_cents: Price


PricingInput = Opt[Annotated[PricingFullInput | PricingPerDayInput, Field(discriminator="mode")]]


class DayPlanInput(Input):
    date: IsoDate
    skills: SkillList


DayPlans = Opt[Annotated[list[DayPlanInput], Items(maximum(MAX_DAYS))]]


_null_if_blank = change(lambda v: v or None)


class EventInput(Input):
    kind: Opt[Literal["camp", "match"]] = "camp"
    title: Annotated[str, Text(trim, minimum(1), maximum(120))]
    description: Annotated[str | None, Text(trim, maximum(4000), blank_to_none)] = None
    audience: Opt[Literal["adults", "juniors", "all"]] = "adults"
    court_id: Annotated[str | None, Always()] = None
    location_name: Annotated[str | None, Text(trim, maximum(120), blank_to_none)] = None
    location_note: Annotated[str | None, Text(trim, maximum(500), blank_to_none)] = None
    methods: Annotated[list[PayMethod], Items(maximum(4)), Always(), Field(default_factory=list)]
    capacity: Annotated[int, Num(whole, minimum(1), maximum(MAX_EVENT_CAPACITY))]
    age_min: Annotated[int | None, Num(whole, minimum(3), maximum(99)), Always()] = None
    age_max: Annotated[int | None, Num(whole, minimum(3), maximum(99)), Always()] = None
    level: Annotated[LevelInput | None, Always()] = None
    signup_deadline: Annotated[IsoInstant | None, Always()] = None
    refund: RefundInput
    listed: Opt[bool] = True
    bring: Annotated[str | None, Text(trim, maximum(1000), blank_to_none)] = None
    schedule: ScheduleInput
    options: Opt[Annotated[list[OptionInput], Items(minimum(1), maximum(MAX_OPTIONS))]] = None
    pricing: PricingInput = None
    waiver_body: Annotated[str | None, Text(trim, maximum(20000), blank_to_none)] = None
    day_plan: DayPlans = None


class OptionUpdateInput(OptionInput):
    dates: Annotated[list[IsoDate] | None, Items(maximum(MAX_DAYS), sorted_distinct)] = None
    capacity: Annotated[int | None, Num(whole, minimum(1), maximum(MAX_EVENT_CAPACITY))] = None


class EventUpdateInput(Input):
    event_id: str
    title: Opt[Annotated[str, Text(trim, minimum(1), maximum(120))]] = None
    description: Annotated[str | None, Text(trim, maximum(4000), _null_if_blank)] = None
    audience: Opt[Literal["adults", "juniors", "all"]] = None
    court_id: str | None = None
    location_name: Annotated[str | None, Text(trim, maximum(120), _null_if_blank)] = None
    location_note: Annotated[str | None, Text(trim, maximum(500), _null_if_blank)] = None
    methods: Opt[Annotated[list[PayMethod], Items(maximum(4))]] = None
    capacity: Opt[Annotated[int, Num(whole, minimum(1), maximum(MAX_EVENT_CAPACITY))]] = None
    age_min: Annotated[int | None, Num(whole, minimum(3), maximum(99))] = None
    age_max: Annotated[int | None, Num(whole, minimum(3), maximum(99))] = None
    level: LevelInput | None = None
    signup_deadline: IsoInstant | None = None
    refund: Opt[RefundInput] = None
    listed: Opt[bool] = None
    bring: Annotated[str | None, Text(trim, maximum(1000), _null_if_blank)] = None
    options: Opt[Annotated[list[OptionUpdateInput], Items(minimum(1), maximum(MAX_OPTIONS))]] = None
    pricing: PricingInput = None
    day_plan: DayPlans = None


class CampQuoteInput(Input):
    event_id: str
    option_id: str
    player_ids: Annotated[list[str], Items(minimum(1), maximum(6))]
