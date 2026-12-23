from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any, TypeGuard

from app.core import numbers
from app.core.db import Db
from app.domains.bookings.repo import confirm_texts as repo
from app.domains.bookings.types import KindGroup
from app.shared import fees, format, time
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.wording import CANCEL_COPY, CLAIMS_COPY, NO_SHOW_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import GroupedMoneyRow, MoneyLine, MoneyRow
    from app.domains.schedule.types import SessionView


def _fill(template: str, values: Mapping[str, Any]) -> str:
    for key, value in values.items():
        template = template.replace("{" + key + "}", str(value))
    return template


def _pct(cents: int, percent: float) -> int:
    return numbers.round_half_up(cents * percent / 100)


HOW: dict[str, str] = {"cash": "in cash", "venmo": "by Venmo", "zelle": "by Zelle"}
PAY_LABEL: dict[str, str] = {"venmo": "Venmo", "zelle": "Zelle"}

UNPAID = ["due", "failed", "charging"]


def _claimed(r: MoneyRow) -> int:
    if r.get("sentAt") and not r.get("notReceivedAt") and r.get("paymentStatus") in UNPAID:
        sent = r.get("sentCents")
        return sent if sent is not None else r.get("priceCents", 0)
    return 0


def _method_key(r: MoneyRow) -> str:
    sent = r.get("sentMethod")
    pay = r.get("payMethod")
    if sent is not None:
        return str(sent)
    if pay is not None:
        return str(pay)
    return "cash"


def no_show_confirm_text(r: MoneyRow, session: SessionView) -> str:
    fee = _pct(r.get("priceCents", 0), session.get("noShowFeePct", 0))
    first = first_name(r.get("playerName", ""))
    sent = _claimed(r)
    if sent or r.get("paymentStatus") == "paid_external":
        paid = sent or r.get("priceCents", 0)
        back = max(0, paid - fee)
        how = HOW.get(_method_key(r), "in cash")
        if not back:
            money = _fill(NO_SHOW_COPY["cardAllKept"], {"amount": format.format_money(paid)})
        elif fee:
            money = _fill(
                NO_SHOW_COPY["outsideKept"],
                {"fee": format.format_money(fee), "back": format.format_money(back), "how": how},
            )
        else:
            money = _fill(NO_SHOW_COPY["outsideAllBack"], {"amount": format.format_money(paid), "how": how})
    elif r.get("paymentStatus") == "paid":
        price = r.get("priceCents", 0)
        if fee >= price:
            money = _fill(NO_SHOW_COPY["cardAllKept"], {"amount": format.format_money(price)})
        elif fee:
            money = _fill(
                NO_SHOW_COPY["cardKept"],
                {"fee": format.format_money(fee), "back": format.format_money(price - fee)},
            )
        else:
            money = _fill(
                NO_SHOW_COPY["cardAllBack"],
                {"amount": format.format_money(max(price, r.get("cardLeftCents") or 0))},
            )
    elif r.get("paymentStatus") == "credit":
        money = NO_SHOW_COPY["packageUsed"] if fee else NO_SHOW_COPY["packageBack"]
    elif r.get("paymentStatus") in UNPAID:
        if not fee:
            money = NO_SHOW_COPY["noFee"]
        elif (
            collection_of(
                pay_method=r.get("payMethod"),
                card_timing=r.get("cardTiming") if r.get("cardTiming") is not None else session.get("cardTiming"),
            )
            == "card_after"
        ):
            money = _fill(
                NO_SHOW_COPY["cardFee"],
                {
                    "payer": r.get("payerName", ""),
                    "total": format.format_money(fees.card_quote(fee)["totalCents"]),
                    "fee": format.format_money(fee),
                },
            )
        else:
            pay = r.get("payMethod")
            money = _fill(
                NO_SHOW_COPY["paysFee"],
                {
                    "payer": r.get("payerName", ""),
                    "fee": format.format_money(fee),
                    "how": (" " + HOW[pay]) if pay is not None and pay in HOW else "",
                },
            )
    else:
        money = NO_SHOW_COPY["nothingToPay"]
    return _fill(
        NO_SHOW_COPY["confirm"],
        {"name": r.get("playerName", ""), "money": money, "payer": first_name(r.get("payerName", "")) or first},
    )


def _money_line(r: MoneyRow) -> MoneyLine:
    sent = _claimed(r)
    payer = r.get("payerName") or r.get("playerName", "")
    if r.get("status") == "invited":
        who = first_name(r.get("playerName", "")) if r.get("payerName") and r.get("payerName") != r.get("playerName") else r.get("playerName", "")
        return {
            "line": _fill(CANCEL_COPY["inviteWithdrawn"], {"name": who}),
            "kind": "invited",
            "outside": 0,
            "name": who,
        }
    if sent and r.get("paymentStatus") != "paid_external":
        method = r.get("sentMethod") or "venmo"
        return {
            "line": _fill(
                CLAIMS_COPY["claimBack"],
                {
                    "name": payer,
                    "amount": format.format_money(sent),
                    "method": PAY_LABEL.get(method, "Venmo"),
                },
            ),
            "kind": "outside",
            "outside": sent,
            "name": r.get("playerName", ""),
        }
    if r.get("paymentStatus") == "paid_external":
        amount = r.get("priceCents", 0)
        return {
            "line": _fill(
                CANCEL_COPY["outsideBack"],
                {
                    "name": payer,
                    "amount": format.format_money(amount),
                    "how": HOW.get(str(r.get("payMethod") or "cash"), "in cash"),
                },
            ),
            "kind": "outside",
            "outside": amount,
            "name": r.get("playerName", ""),
        }
    if r.get("paymentStatus") == "paid":
        return {
            "line": _fill(
                CANCEL_COPY["cardBack"],
                {
                    "name": payer,
                    "amount": format.format_money(max(r.get("priceCents", 0), r.get("cardLeftCents") or 0)),
                },
            ),
            "kind": "card",
            "outside": 0,
            "name": r.get("playerName", ""),
        }
    if r.get("paymentStatus") == "credit":
        return {
            "line": _fill(CANCEL_COPY["packageBack"], {"name": r.get("playerName", "")}),
            "kind": "package",
            "outside": 0,
            "name": r.get("playerName", ""),
        }
    return {
        "line": _fill(CANCEL_COPY["notPaid"], {"name": payer}),
        "kind": "unpaid",
        "outside": 0,
        "name": payer,
    }


def _grouped_lines(rows: Sequence[GroupedMoneyRow]) -> list[str]:
    players = list(dict.fromkeys(r.get("playerName", "") for r in rows))
    out: list[str] = []
    for name in players:
        mine = [r for r in rows if r.get("playerName") == name]
        kinds: dict[str, KindGroup] = {}
        for r in mine:
            line = _money_line(r)
            key = line["kind"]
            group = kinds.get(key)
            if group is None:
                group = KindGroup({"rows": [], "lines": []})
                kinds[key] = group
            group["rows"].append(r)
            group["lines"].append(line)
        payer = mine[0].get("payerName") or name
        for kind, group in kinds.items():
            dates = time.dates_list([r["startsAt"] for r in group["rows"]], group["rows"][0]["timezone"])
            total = 0
            for r in group["rows"]:
                if kind == "card":
                    total += max(r.get("priceCents", 0), r.get("cardLeftCents") or 0)
                elif kind == "outside":
                    total += _claimed(r) or r.get("priceCents", 0)
            if kind == "card":
                line_text = _fill(CANCEL_COPY["cardBack"], {"name": payer, "amount": format.format_money(total)})
            elif kind == "outside":
                first_row = group["rows"][0]
                sent = first_row.get("sentMethod")
                pay = first_row.get("payMethod")
                key = sent if sent is not None else (pay if pay is not None else "cash")
                line_text = _fill(
                    CANCEL_COPY["outsideBack"],
                    {
                        "name": payer,
                        "amount": format.format_money(total),
                        "how": HOW.get(str(key), "in cash"),
                    },
                )
            elif kind == "package":
                line_text = _fill(CANCEL_COPY["packageBackMany"], {"name": name})
            elif kind == "invited":
                line_text = _fill(
                    CANCEL_COPY["inviteWithdrawn"],
                    {"name": first_name(name) if payer != name else name},
                )
            else:
                line_text = CANCEL_COPY["notPaidPlain"] if len(players) == 1 else _fill(CANCEL_COPY["notPaid"], {"name": payer})
            out.append(f"{dates}: {line_text}")
    return out


def _is_grouped(r: MoneyRow) -> TypeGuard[GroupedMoneyRow]:
    return bool(r.get("startsAt") and r.get("timezone"))


def money_lines(rows: Sequence[MoneyRow]) -> list[str]:
    counts: dict[str, int] = {}
    for r in rows:
        counts[r.get("playerName", "")] = counts.get(r.get("playerName", ""), 0) + 1
    grouped = [r for r in rows if _is_grouped(r)]
    if len(grouped) == len(rows) and any(n > 1 for n in counts.values()):
        return _grouped_lines(grouped)
    lines = [_money_line(r) for r in rows]
    unpaid = list(dict.fromkeys(line["name"] for line in lines if line["kind"] == "unpaid"))
    invited = list(dict.fromkeys(line["line"] for line in lines if line["kind"] == "invited"))
    paid = [line for line in lines if line["kind"] != "unpaid" and line["kind"] != "invited"]
    out: list[str] = []
    if len(paid) <= 3:
        out.extend(line["line"] for line in paid)
    else:
        card = sum(1 for line in paid if line["kind"] == "card")
        outside = sum(line["outside"] for line in paid)
        if card:
            out.append(_fill(CANCEL_COPY["summaryCard"], {"n": card}))
        if outside:
            out.append(_fill(CANCEL_COPY["summaryOutside"], {"amount": format.format_money(outside)}))
    out.extend(invited)
    if unpaid and not paid and len(rows) - len(invited) > 1:
        out.append(CANCEL_COPY["noOnePaid"])
    elif len(unpaid) == 1:
        out.append(_fill(CANCEL_COPY["notPaid"], {"name": unpaid[0]}))
    elif len(unpaid) > 1:
        out.append(_fill(CANCEL_COPY["notPaidSome"], {"names": format.name_list(unpaid)}))
    return out


def _told_text(rows: Sequence[MoneyRow]) -> str:
    payers = {r.get("payerId") for r in rows}
    if len(payers) == 1:
        first_row = rows[0]
        who = first_name(first_row.get("playerName", "")) if first_row.get("payerName") == first_row.get("playerName") else first_row.get("payerName", "")
        return _fill(CANCEL_COPY["toldOne"], {"who": who})
    return _fill(CANCEL_COPY["toldMany"], {"n": len(rows)})


async def cancel_confirm_text(db: Db, session: SessionView) -> str:
    rows = await db.query(repo.CANCEL_ROWS, [session.get("id")])
    head = _fill(
        CANCEL_COPY["confirm"],
        {
            "title": session.get("title", ""),
            "date": time.format_date_time(session["startsAt"], session.get("timezone", ""), {"hour": None, "minute": None}),
        },
    )
    if not rows:
        return f"{head} {CANCEL_COPY['nobody']}"
    return " ".join([head, *money_lines(rows), _told_text(rows)])


async def rain_out_confirm_text(db: Db, session_ids: list[str], day_text: str, later: bool) -> str:
    rows = await db.query(repo.RAIN_ROWS, [session_ids])
    n = len(session_ids)
    if later:
        template = CANCEL_COPY["rainOutLater"]
    elif n == 1:
        template = CANCEL_COPY["rainOutOne"]
    elif n == 2:
        template = CANCEL_COPY["rainOutTwo"]
    else:
        template = CANCEL_COPY["rainOutAll"]
    head = _fill(template, {"n": n, "date": day_text})
    if not rows:
        return f"{head} {CANCEL_COPY['nobody']}"
    return " ".join([head, *money_lines(rows), _told_text(rows)])


def remove_confirm_text(r: MoneyRow) -> str:
    payer = first_name(r.get("playerName", "")) if r.get("payerName") == r.get("playerName") else r.get("payerName", "")
    payer_first = first_name(r.get("payerName", ""))
    sent = _claimed(r)
    if sent and r.get("paymentStatus") != "paid_external":
        method = r.get("sentMethod") or "venmo"
        money = _fill(
            CLAIMS_COPY["claimBack"],
            {
                "name": r.get("payerName", ""),
                "amount": format.format_money(sent),
                "method": PAY_LABEL.get(method, "Venmo"),
            },
        )
        money = re.sub(r"\.$", "", money)
    elif sent or r.get("paymentStatus") == "paid_external":
        money = _fill(
            CANCEL_COPY["removeOutside"],
            {
                "payer": payer_first,
                "amount": format.format_money(sent or r.get("priceCents", 0)),
                "how": HOW.get(_method_key(r), "in cash"),
            },
        )
    elif r.get("paymentStatus") == "paid":
        money = _fill(
            CANCEL_COPY["removeCard"],
            {
                "payer": payer,
                "amount": format.format_money(max(r.get("priceCents", 0), r.get("cardLeftCents") or 0)),
            },
        )
    elif r.get("paymentStatus") == "credit":
        money = CANCEL_COPY["removePackage"]
    else:
        money = CANCEL_COPY["removeNothing"]
    return _fill(CANCEL_COPY["remove"], {"name": r.get("playerName", ""), "money": money, "who": payer})
