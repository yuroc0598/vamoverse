from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import TypedDict

from app.core.text import fill
from app.shared.fees import processing_fee_cents
from app.shared.format_money import format_money
from app.shared.wording import ADMIT_COPY, CANCEL_COPY, MONEY_FATE_COPY, PAY_METHOD_LABELS, REFUND_RESULT_COPY


class MoveFull(TypedDict):
    group: str
    capacity: int
    taken: int
    name: str
    count: int
    kids: bool
    daily: bool
    waiting: list[str]


class RefundResult(TypedDict):
    name: str
    cardBackCents: int
    baseCents: int
    directBackCents: int
    payer: str
    method: str | None


def _method_word(m: str) -> str:
    return m if m == "card" or m == "cash" else PAY_METHOD_LABELS.get(m, m)


def _or_list(words: list[str]) -> str:
    if len(words) <= 1:
        return "".join(words)
    return ", ".join(words[:-1]) + " or " + words[-1]


def _spots(n: int) -> str:
    return str(n) + " " + ("spot" if n == 1 else "spots")


def _how_to_pay(amount_cents: int, method: str | None, methods: Sequence[str]) -> str:
    amount, card = format_money(amount_cents), format_money(amount_cents + processing_fee_cents(amount_cents))
    if len(methods) > 1:
        direct = _or_list([_method_word(m) for m in methods if m != "card"])
        return fill(ADMIT_COPY["payOrCard"], amount=amount, how=direct, card=card) if "card" in methods else f"{amount} ({direct})"
    if method == "card":
        return f"{card} by card"
    if method == "cash":
        return f"{amount} in cash"
    return f"{amount} by {PAY_METHOD_LABELS.get(method, method)}" if method else ""


@dataclass
class AdmitConfirm:
    group: str
    capacity: int
    taken: int
    name: str
    count: int
    kids: bool
    daily: bool
    payer: str | None
    amount_cents: int
    method: str | None
    methods: Sequence[str] | None = None


@dataclass
class AdmitAsk:
    group: str
    capacity: int
    taken: int
    name: str
    count: int
    price_cents: int
    offered: str | None = None


def admit_ask_text(ask: AdmitAsk) -> str:
    pay = fill(ADMIT_COPY["askPay"], name=ask.name, price=format_money(ask.price_cents)) if ask.price_cents > 0 else ""
    if ask.taken >= ask.capacity:
        return fill(ADMIT_COPY["askFull"], group=ask.group, taken=ask.taken, capacity=ask.capacity, count=ask.count, pay=pay)
    if ask.offered:
        return fill(ADMIT_COPY["askOffer"], taken=ask.taken, capacity=ask.capacity, offered=ask.offered, count=ask.count, pay=pay)
    return fill(ADMIT_COPY["askRoom"], count=ask.count, pay=pay)


def admit_confirm_text(ask: AdmitConfirm) -> str:
    group, capacity, taken, name, count, kids, daily = ask.group, ask.capacity, ask.taken, ask.name, ask.count, ask.kids, ask.daily
    payer, amount_cents, method, methods = ask.payer, ask.amount_cents, ask.method, ask.methods
    what = _how_to_pay(amount_cents, method, methods or [])
    pay = fill(ADMIT_COPY["pay"], payer=payer, what=what) if payer and amount_cents > 0 and what else ""
    template = ADMIT_COPY[f"confirm{'Daily' if daily else ''}{'Over' if taken > capacity else ''}"]
    people = "kids" if kids else "players"
    return fill(template, group=group, capacity=_spots(capacity), taken=taken, limit=capacity, name=name, count=count, people=people, pay=pay)


def queue_text(waiting: int, asking: int) -> str | None:
    parts = [ADMIT_COPY["waiting"].replace("{n}", str(waiting)) if waiting else None, ADMIT_COPY["asking"].replace("{n}", str(asking)) if asking else None]
    joined = " · ".join(p for p in parts if p)
    return joined or None


def _waiting_text(names: list[str]) -> str:
    if not names:
        return ""
    if len(names) > 2:
        return ADMIT_COPY["waitingCount"].replace("{n}", str(len(names)))
    return (ADMIT_COPY["waitingOne"] if len(names) == 1 else ADMIT_COPY["waitingMany"]).replace("{names}", name_list(names))


def move_full_text(o: MoveFull) -> str:
    over = o.get("taken", 0) > o.get("capacity", 0)
    daily = o.get("daily")
    text = ADMIT_COPY["moveFullDailyOver" if over else "moveFullDaily"] if daily else ADMIT_COPY["moveFullOver" if over else "moveFull"]
    people = "kids" if o["kids"] else "players"
    waiting = _waiting_text(o["waiting"])
    return fill(
        text,
        group=o["group"],
        capacity=_spots(o["capacity"]),
        taken=o["taken"],
        limit=o["capacity"],
        waiting=waiting,
        name=o["name"],
        count=o["count"],
        people=people,
    )


def moved_pay_text(cents: int, group: str, method: str | None) -> str:
    if method == "cash":
        how = " in cash"
    elif method and method != "card":
        how = " by " + PAY_METHOD_LABELS.get(method, method)
    else:
        how = ""
    return fill(ADMIT_COPY["movedPay"], amount=format_money(cents), group=group, how=how)


def name_list(names: list[str], word: str = "and") -> str:
    if len(names) <= 1:
        return "".join(names)
    return ", ".join(names[:-1]) + " " + word + " " + names[-1]


def birth_first(first: str, rest: list[str], rank: dict[str, int] | None = None) -> str:
    order = rank or {}
    return name_list(sorted(dict.fromkeys([first, *rest]), key=lambda n: (order.get(n, 999), n)))


def refund_result_text(o: RefundResult) -> str:
    fee = o["cardBackCents"] - o["baseCents"]
    parts = [fill(REFUND_RESULT_COPY["removed"], name=o["name"])]
    if o["cardBackCents"] > 0:
        fee_text = REFUND_RESULT_COPY["fee"].replace("{fee}", format_money(fee)) if fee > 0 else ""
        parts.append(fill(REFUND_RESULT_COPY["card"], amount=format_money(o["cardBackCents"]), fee=fee_text, base=format_money(o["baseCents"])))
    if o["directBackCents"] > 0:
        method = o["method"]
        if method == "cash":
            how = " in cash"
        elif method == "venmo" or method == "zelle":
            how = " by " + PAY_METHOD_LABELS[method]
        else:
            how = ""
        parts.append(fill(REFUND_RESULT_COPY["sendBack"], payer=o["payer"], amount=format_money(o["directBackCents"]), how=how))
    if len(parts) == 1:
        parts.append(REFUND_RESULT_COPY["noRefund"])
    return " ".join(parts)


def cancel_done_text(cancelled: int, notified: int) -> str:
    def count(n: int, one: str, many: str) -> str:
        return str(n) + " " + (one if n == 1 else many)

    first = CANCEL_COPY["done"].replace("{count}", count(cancelled, "lesson", "lessons"))
    second = CANCEL_COPY["noneTold"]
    if notified:
        second = fill(CANCEL_COPY["told"], count=count(notified, "player", "players"), was="was" if notified == 1 else "were")
    return first + " " + second


def money_fate_text(
    *,
    moved_to: str | None = None,
    card_back_cents: int,
    card_fee_back_cents: int | None = None,
    sent_back_cents: int,
    open_back_cents: int,
    open_back_method: str | None = None,
) -> str | None:
    how = " in cash" if open_back_method == "cash" else f" by {PAY_METHOD_LABELS[open_back_method]}" if open_back_method in PAY_METHOD_LABELS else ""
    fee, back = card_fee_back_cents or 0, format_money(card_back_cents)
    parts: list[str] = []
    if moved_to:
        parts.append(fill(MONEY_FATE_COPY["movedTo"], label=moved_to))
    if card_back_cents > 0 and fee > 0:
        parts.append(fill(MONEY_FATE_COPY["refundedWithFee"], amount=back, base=format_money(card_back_cents - fee), fee=format_money(fee)))
    elif card_back_cents > 0:
        parts.append(fill(MONEY_FATE_COPY["refunded"], amount=back))
    if sent_back_cents > 0:
        parts.append(fill(MONEY_FATE_COPY["sentBack"], amount=format_money(sent_back_cents)))
    if open_back_cents > 0:
        parts.append(fill(MONEY_FATE_COPY["toSendBack"], amount=format_money(open_back_cents), how=how))
    return " · ".join(parts) or None
