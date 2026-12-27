from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from app.migrate import MIGRATIONS
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

PRICE = 22500
ROW = """SELECT status, payment_status AS pay, price_cents AS price, balance_due_cents AS balance, paid_external_cents AS paid, pay_method AS way,
  sent_cents AS sent, sent_back_cents AS sent_back, not_received_at IS NOT NULL AS denied FROM event_registrations WHERE id = $1"""


class OldCamp:
    def __init__(self, api: httpx.AsyncClient) -> None:
        self.api = api
        self.alex: dict[str, str] = {}
        self.dave: dict[str, str] = {}
        self.provider = self.family = self.event = self.group = self.other = self.order = ""
        self.days: list[str] = []
        self.regs: list[str] = []

    async def open(self, kids: int = 1, first_in: int = 3, together: bool = False, kind: str = "camp") -> "OldCamp":
        coach = await world.coach("Alex Rivera")
        self.provider = coach["providerId"]
        await db.db.query(
            "UPDATE providers SET venmo_handle = 'alexr', zelle_contact = 'a@example.com', safety_status = 'verified' WHERE id = $1", [self.provider]
        )
        self.alex = await on_the_phone(coach)
        parent = await world.player("Dave Kim")
        self.family, self.dave = parent["userId"], await on_the_phone(parent)
        children = [(await world.junior(parent, name, 2014))["id"] for name in ("Noah Kim", "Leo Kim")[:kids]]
        schedule = {
            "startDate": (date.today() + timedelta(days=first_in)).isoformat(),
            "endDate": (date.today() + timedelta(days=first_in + 2)).isoformat(),
            "startTime": "09:00",
            "endTime": "12:00",
        }
        options = [{"label": "Whole camp", "priceCents": PRICE}, {"label": "Small group", "priceCents": 7500}]
        if kind == "match":
            options = [{**option, "capacity": 8, "division": {"format": "singles", "gender": "open"}} for option in options]
        refund = {"fullRefundDaysBefore": 7, "lateRefundPct": 50}
        wish = {"title": "Winter Junior Camp", "audience": "juniors", "methods": ["venmo", "zelle", "cash"], "schedule": schedule, "refund": refund}
        camp = await world.camp(coach, kind=kind, options=options, **wish)
        self.event, self.group, self.other = camp["event"]["id"], camp["options"][0]["id"], camp["options"][1]["id"]
        self.days = [d["id"] for d in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [self.event])]
        entries = [{"playerId": child, "optionId": self.group} for child in children]
        made = await self.post(f"/events/{self.event}/registrations", {"entries": entries, "photoConsent": True, "method": "venmo"}, self.dave)
        assert made.status_code == 201, made.text[:300]
        self.regs = [r["id"] for r in made.json()["registrations"]]
        [row] = await db.db.query("SELECT order_id FROM event_registrations WHERE id = $1", [self.regs[0]])
        self.order = row["order_id"] or ""
        for path in [f"/orders/{self.order}"] if together else [f"/registrations/{reg}" for reg in self.regs]:
            assert (await self.post(f"{path}/mark-sent", {"method": "venmo"}, self.dave)).is_success
        return self

    async def post(self, path: str, body: dict[str, Any] | None = None, who: dict[str, str] | None = None) -> httpx.Response:
        return await self.api.post(f"/v1{path}", headers=keyed(who or self.alex), json=body or {})

    async def gives_up(self, reg: str, day: str) -> None:
        look = await self.api.get(f"/v1/registrations/{reg}/days/{day}/cancel-preview", headers=self.dave)
        wish = {"version": look.json()["cancelQuote"]["version"], "reasonKey": "sick"}
        assert (await self.post(f"/registrations/{reg}/days/{day}/cancel", wish, self.dave)).is_success

    async def left(self, reg: str, bill: int, back: int, *, status: str = "confirmed", pay: str = "due", days: int = 2, report: bool = True) -> str:
        await db.db.query(
            "UPDATE event_registrations SET price_cents = $2, balance_due_cents = CASE WHEN $4 = 'paid_external' THEN NULL ELSE $2 END,"
            " status = $3, payment_status = $4,"
            " day_ids = $5, billed_day_ids = NULL, billed_late_day_ids = NULL, billed_day_starts = NULL, billed_late_day_starts = NULL WHERE id = $1",
            [reg, bill, status, pay, self.days[-days:]],
        )
        [row] = await db.db.query("SELECT sent_at, sent_cents FROM event_registrations WHERE id = $1", [reg])
        check = f"clc_{uuid4().hex}"
        await db.db.query(
            "INSERT INTO claim_checks (id, provider_id, registration_id, claim_cents, method, claimed_at, back_cents, reason)"
            " VALUES ($1, $2, $3, $4, 'venmo', date_trunc('milliseconds', $5::timestamptz), $6, 'A day cancelled')",
            [check, self.provider, reg, row["sent_cents"], row["sent_at"], back],
        )
        if not report:
            await db.db.query("UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL WHERE id = $1", [reg])
        return check

    async def receipt(self, reg: str, cents: int) -> str:
        receipt = f"orc_{uuid4().hex}"
        await db.db.query(
            "INSERT INTO outside_receipts (id, provider_id, registration_id, amount_cents, method, received_at, claim_key)"
            " SELECT $1, $2, $3, $4, 'venmo', now(), $3 || ':' || to_char(c.claimed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')"
            " FROM claim_checks c WHERE c.registration_id = $3",
            [receipt, self.provider, reg, cents],
        )
        return receipt

    async def marked_paid(self, reg: str, cents: int) -> str:
        receipt = await self.receipt(reg, cents)
        await db.db.query(
            "UPDATE event_registrations SET payment_status = 'paid_external', paid_external_cents = $2, balance_due_cents = NULL, paid_external_at = now(),"
            " sent_method = NULL, sent_at = NULL, sent_cents = NULL WHERE id = $1",
            [reg, cents],
        )
        return receipt

    async def answered(self, reg: str, back: int) -> None:
        await self.receipt(reg, PRICE)
        await db.db.query("UPDATE claim_checks SET got = true, answered_at = now() WHERE registration_id = $1", [reg])
        await self.refund(reg, back)

    async def refund(self, reg: str, cents: int) -> None:
        await db.db.query(
            "INSERT INTO refunds_due (id, provider_id, registration_id, amount_cents, method, reason, from_claim)"
            " VALUES ($1, $2, $3, $4, 'venmo', 'A day cancelled', true)",
            [f"rfd_{uuid4().hex}", self.provider, reg, cents],
        )

    async def notice(self, key: str, body: str) -> None:
        await db.db.query(
            "INSERT INTO notifications (id, user_id, kind, title, body, dedupe_key) VALUES ($1, $2, 'event.moved', 'About the camp', $3, $4)",
            [f"ntf_{uuid4().hex}", self.family, body, key],
        )

    async def row(self, reg: str) -> dict[str, Any]:
        return dict((await db.db.query(ROW, [reg]))[0])

    async def books(self, reg: str) -> tuple[list[int], list[int]]:
        got = await db.db.query("SELECT amount_cents AS n FROM outside_receipts WHERE registration_id = $1 ORDER BY created_at, amount_cents DESC", [reg])
        back = await db.db.query("SELECT amount_cents AS n FROM refunds_due WHERE registration_id = $1 ORDER BY created_at, amount_cents DESC", [reg])
        return [r["n"] for r in got], [r["n"] for r in back]

    async def back(self, check: str) -> int:
        return (await db.db.query("SELECT back_cents FROM claim_checks WHERE id = $1", [check]))[0]["back_cents"]

    async def asked(self) -> list[tuple[str, dict[str, Any]]]:
        cards = (await self.api.get("/v1/todo", headers=self.alex)).json()["cards"]
        yes = [a for c in cards if c["kind"] in ("claim", "claim_check") for a in c["actions"] if a["key"] == "yes"]
        return [(a["confirm"]["text"], a["request"]) for a in yes]

    async def say(self, request: dict[str, Any]) -> httpx.Response:
        return await self.api.request(request["method"], request["path"], headers=keyed(self.alex), json=request["body"] or {})


async def upgrade() -> None:
    await db.db.query((MIGRATIONS / "0267_camp_report_backs.sql").read_text())
