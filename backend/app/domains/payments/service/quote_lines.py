from datetime import datetime

from app.core import clock
from app.core.numbers import round_half_up
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time, format_time


def _free_until_text(iso: str, zone: str) -> str:
    day = format_date_time(iso, zone, {"hour": None, "minute": None})
    at = format_date_time(iso, zone, {"weekday": None, "month": None, "day": None, "hour": "numeric", "minute": None})
    return f"{day} at {at}"


def _day_text(iso: str, zone: str) -> str:
    return format_date_time(iso, zone, {"hour": None, "minute": None})


def _short_day_text(iso: str, zone: str) -> str:
    return format_date_time(iso, zone, {"weekday": None, "hour": None, "minute": None})


def _kept_word(kept_pct: int) -> str:
    return {50: "half", 100: "the full price", 0: "nothing"}.get(kept_pct, f"{kept_pct}%")


CASE12_TEXT = "This payment page was out of date. Below are today’s price and terms."

KIND_WORDS = {"private": "private", "semi_private": "semi-private", "group": "group", "hitting": "hitting"}


def _kinds_text(kinds: list[str]) -> str:
    words = [KIND_WORDS.get(k, k) for k in kinds]
    if len(words) > 2:
        return f"{', '.join(words[:-1])} and {words[-1]} lessons"
    return f"{' and '.join(words)} lessons"


def _back_sentence(back: int, card_fee: bool, name: str | None = None) -> str:
    who = f" for {name}" if name else ""
    if back <= 0:
        return f"If you cancel now, nothing comes back{who}."
    tail = ", without the card fee" if card_fee else ""
    return f"If you cancel now, {format_money(back)} comes back{who}{tail}."


def _deadline_due(old: dict, new: dict, zone: str, stop_ms: int | None) -> tuple[str, int, str] | None:
    if old["price"] != new["price"]:
        return None
    if new["back"] < old["back"] and old.get("freeUntil"):
        return f"Free cancelling ended {_free_until_text(old['freeUntil'], zone)}.", new["back"], old["freeUntil"]
    if (
        stop_ms is not None
        and old.get("freeUntil") != new.get("freeUntil")
        and new.get("freeUntil")
        and clock.past_cutoff(stop_ms, clock.ms(datetime.fromisoformat(new["freeUntil"])))
    ):
        free_until = new["freeUntil"] or ""
        return f"Free cancelling ended {_free_until_text(free_until, zone)}.", new["back"], free_until
    return None


def _deadline_lines(pairs: list[tuple[str, int, str, str]], card_fee: bool, total: int) -> list[str]:
    groups: dict[str, list[tuple[int, str]]] = {}
    order: dict[str, str] = {}
    for first, back, name, iso in pairs:
        groups.setdefault(first, []).append((back, name))
        order.setdefault(first, iso)
    lines: list[str] = []
    whole = len(groups) == 1 and len(pairs) == total
    for first, members in sorted(groups.items(), key=lambda item: order[item[0]]):
        if whole:
            lines.extend([first, _back_sentence(sum(back for back, _ in members), card_fee)])
        elif len(members) == 1:
            [[back, name]] = members
            lines.extend([f"{first[:-1]} for {name}.", _back_sentence(back, card_fee, name)])
        elif len(groups) == 1:
            names = [name for _, name in members]
            who = names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"
            lines.extend([f"{first[:-1]} for {who}.", _back_sentence(sum(back for back, _ in members), card_fee, who)])
        else:
            lines.extend([first, _back_sentence(sum(back for back, _ in members), card_fee)])
    return lines


def _day_lines(old: dict, new: dict, zone: str) -> list[str]:
    old_days = {d["id"]: d for d in old.get("days", [])}
    new_days = {d["id"]: d for d in new.get("days", [])}
    lines = []
    for did, day in old_days.items():
        current = new_days.get(did)
        if day.get("status") == "cancelled":
            continue
        if current is None or current["status"] == "cancelled":
            lines.append(f"{_day_text(day['startsAt'], zone)} was cancelled.")
        elif current["startsAt"] != day["startsAt"]:
            lines.append(f"{_short_day_text(day['startsAt'], zone)} moved to {_day_text(current['startsAt'], zone)}.")
    return lines


def _rule_lines(old: dict, new: dict, provider: str) -> list[str]:
    if old.get("fullDays") != new.get("fullDays"):
        return [f"{provider} changed the cancellation terms: free cancelling now ends {new['fullDays'] * 24} hours before, not {old['fullDays'] * 24}."]
    if old.get("latePct") == new.get("latePct"):
        return []
    kept_new = round_half_up(new["price"] * (100 - new["latePct"]) / 100)
    kept_old = round_half_up(old["price"] * (100 - old["latePct"]) / 100)
    new_word, old_word = _kept_word(100 - new["latePct"]), _kept_word(100 - old["latePct"])
    return [f"{provider} changed the cancellation terms: the late fee is now {format_money(kept_new)} ({new_word}), not {format_money(kept_old)} ({old_word})."]


def booking_rule_lines(old: dict, new: dict, provider: str) -> list[str]:
    if old.get("windowHours") != new.get("windowHours"):
        return [f"{provider} changed the cancellation terms: free cancelling now ends {new['windowHours']} hours before, not {old['windowHours']}."]
    if old.get("feePct") == new.get("feePct"):
        return []
    kept_new = round_half_up(new["price"] * new["feePct"] / 100)
    kept_old = round_half_up(old["price"] * old["feePct"] / 100)
    new_word, old_word = _kept_word(new["feePct"]), _kept_word(old["feePct"])
    return [f"{provider} changed the cancellation terms: the late fee is now {format_money(kept_new)} ({new_word}), not {format_money(kept_old)} ({old_word})."]


def stopped_lines(
    kind: str,
    stored: dict,
    live: dict | None,
    zone: str,
    provider_name: str,
    reason: str | None = None,
    stop_ms: int | None = None,
    blocked_text: str | None = None,
) -> list[str]:
    trailer = "Nothing was charged." if kind == "purchase" else "Nothing was booked or charged."
    if reason == "version_changed":
        return [trailer]
    if reason == "blocked":
        return [blocked_text or f"You can’t book with {first_name(provider_name)}.", trailer]
    old_detail = stored.get("detail")
    if live is None or not isinstance(old_detail, dict) or "detail" not in live:
        return [CASE12_TEXT, trailer]
    if kind == "purchase":
        return _pack_lines(old_detail, live["detail"], trailer)
    prices = sum(m["price"] for m in old_detail.get("members", []))
    card_fee = (stored.get("totalCents") or 0) > prices
    return _member_lines(old_detail, live["detail"], zone, first_name(provider_name), trailer, stop_ms, card_fee)


def _valid_text(days: int) -> str:
    months, rest = divmod(days, 30)
    return f"{days} days" if rest else f"{months} month{'' if months == 1 else 's'}"


def _days_line(name: str, old: int | None, new: int | None) -> str:
    if new is None:
        return f"{name} no longer have an end date."
    if old is None:
        return f"{name} are now valid for {_valid_text(new)}. Before, they had no end date."
    before = str(old // 30) if old % 30 == 0 and new % 30 == 0 else _valid_text(old)
    return f"{name} are now valid for {_valid_text(new)}, not {before}."


def _pack_lines(old: dict, new: dict, trailer: str) -> list[str]:
    lines = []
    if old.get("pkgPrice") != new.get("pkgPrice"):
        lines.append(f"{new['name']} now cost {format_money(new['pkgPrice'])}, not {format_money(old['pkgPrice'])}.")
    if old.get("validDays") != new.get("validDays"):
        lines.append(_days_line(new["name"], old.get("validDays"), new.get("validDays")))
    if old.get("kinds") != new.get("kinds"):
        lines.append(f"{new['name']} now count for {_kinds_text(new['kinds'])}, not {_kinds_text(old['kinds'])}.")
    if not lines:
        return [CASE12_TEXT, trailer]
    lines.append(trailer)
    return lines


def _member_lines(old_detail: dict, new_detail: dict, zone: str, provider: str, trailer: str, stop_ms: int | None, card_fee: bool = False) -> list[str]:
    old_members = {m["id"]: m for m in old_detail.get("members", [])}
    new_members = {m["id"]: m for m in new_detail.get("members", [])}
    if set(old_members) != set(new_members):
        return [CASE12_TEXT, trailer]
    booking_kind = old_detail.get("kind") == "booking"
    days: list[str] = []
    dues: list[tuple[str, int, str, str]] = []
    frees: list[tuple[str, int, str]] = []
    rules: list[str] = []
    spots: list[str] = []
    for mid, new in new_members.items():
        old = old_members[mid]
        member_days = _day_lines(old, new, zone)
        days.extend(member_days)
        if not member_days:
            due = _deadline_due(old, new, zone, stop_ms)
            player = new.get("player") or old.get("player")
            name = first_name(player) if player else "your child"
            if due is not None:
                dues.append((due[0], due[1], name, due[2]))
            elif stop_ms is not None and len(new_members) > 1 and new.get("freeUntil") and clock.ms(datetime.fromisoformat(new["freeUntil"])) > stop_ms:
                frees.append((new["freeUntil"], new["back"], name))
        rules.extend((booking_rule_lines if booking_kind else _rule_lines)(old, new, provider))
        if not booking_kind:
            if old.get("room", True) and not new.get("room", True):
                spots.append("The last spot was just taken.")
            elif old.get("held", True) and not new.get("held", True):
                until = new.get("heldUntil") or old.get("heldUntil")
                if until:
                    spots.append(f"Your spot was held until {format_time(until, zone)}.")
    lines = _deadline_lines(dues, card_fee, len(new_members)) + days + rules + spots
    if dues and frees:
        for iso, _back, name in sorted(frees):
            lines.append(f"Free cancelling for {name} ends {_free_until_text(iso, zone)}.")
    old_sum = sum(m["price"] for m in old_members.values())
    new_sum = sum(m["price"] for m in new_members.values())
    if old_sum != new_sum and not days:
        lines.insert(0, f"It now costs {format_money(new_sum)}, not {format_money(old_sum)}.")
    if not lines:
        return [CASE12_TEXT, trailer]
    seen: list[str] = []
    for line in lines:
        if line not in seen:
            seen.append(line)
    seen.append(trailer)
    return seen
