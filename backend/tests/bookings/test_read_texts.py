import json
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any

from app.core.db import Row
from app.domains.bookings.service import booking_detail as detail_svc
from app.domains.bookings.service import confirm_texts as confirm_svc
from app.domains.bookings.service import confirmation as confirmation_svc
from app.domains.bookings.service import headline as headline_svc
from app.domains.bookings.service import series_span as span_svc
from app.domains.bookings.types import Booking, HeadlineAsk, MoneyRow, OrCard
from app.domains.schedule.types import SessionView

EXPECTED = json.loads(
    """{"noshow_paid_nofee":"Mark Maya Chen as a no-show? Your policy has no no-show fee, so all $41.51 goes back to their card, and Li will be told.\""""
    ""","noshow_p"""
    """aid_fee":"Mark Maya Chen as a no-show? Per your policy you keep $20 and $20 goes back to their card, and Li will be told.","noshow_paid_fullfee":"Mark"""
    """ Maya Chen as a no-show? Per your policy you keep the full $40, and Li will be told.","noshow_credit_fee":"Mark Maya Chen as a no-show? Per your polic"""
    """y the package lesson is used, and Li will be told.","noshow_credit_nofee":"Mark Maya Chen as a no-show? Your policy has no no-show fee, so the lesson """
    """goes back on their package, and Li will be told.","noshow_due_nofee":"Mark Maya Chen as a no-show? Your policy has no no-show fee, so there’s nothing """
    """to pay, and Li will be told.","noshow_due_cash_fee":"Mark Maya Chen as a no-show? Li Chen still pays your $10 no-show fee in cash, and Li will be told"""
    """.","noshow_due_cardafter":"Mark Maya Chen as a no-show? Li Chen still pays your $10 no-show fee, and Li will be told."""
    """","noshow_claimed":"Mark Maya Chen as a no-show? Per your policy you keep $10 and send $30 back by Venmo, and Li will be told.","noshow_external":"Mar"""
    """k Maya Chen as a no-show? Per your policy you keep $10 and send $30 back by Zelle, and Li will be told.","noshow_other":"Mark Maya Chen as a no-show? """
    """There’s nothing to pay, and Li will be told.","money_mixed":["Li Chen gets $40 back on their card.","Noah Kim and Li Chen haven’t paid, so there’s not"""
    """hing to refund for them."],"money_many_paid":["4 get their money back on their card."],"money_unpaid_some":["No one has paid yet, so there’s nothing t"""
    '''o refund."],"remove_claim":"Remove Maya Chen? Li Chen says $40 was sent by Venmo. You’ll be asked if it arrived Li Chen will be told.","remove_card":"'''
    """Remove Maya Chen? Li Chen gets $40 back on their card. Li Chen will be told.","remove_credit":"Remove Maya Chen? The lesson goes back on their package"""
    """. Li Chen will be told.","remove_nothing":"Remove Maya Chen? Nothing was paid, so there’s nothing to refund. Li Chen will be told.","head_cash":{"tone"""
    """":"wait","title":"You’re booked · pay Alex Rivera","body":null},"head_held":{"tone":"wait","title":"Save a card to confirm","body":"Your spot is held """
    """until Tue, May 19, 6:00 PM."},"head_invited":{"tone":"wait","title":"Alex Rivera added you","body":"Confirm by Tue, May 19, 6:00 PM."},"head_failed":{"""
    """"tone":"bad","title":"Card didn’t go through · $40 to pay","body":"Pay $40 with another card, or pay Alex another way. Was due Mon, Jun 1."},"head_fai"""
    """led_orcard":{"tone":"bad","title":"Card didn’t go through · $40 to pay","body":"Pay $40 in cash or Venmo instead of $43 by card. Was due Mon, Jun 1."}"""
    ""","head_expired":{"tone":"bad","title":"This spot isn\u2019t held any more.","body":"The spot was taken; you were refunded in full."},"""
    """"head_expired_wait":{"tone":"bad","title":"This hold expired","body":"The spot was taken; you were refunded in full."},"""
    """"head_cancelled":{"tone":"bad","tit"""
    """le":"Cancelled","body":"Refunded."},"head_wait":{"tone":"wait","title":"You’re on the waitlist","body":"If a spot opens we’ll let you know right away."""
    """ Nothing is charged until then."},"head_request":{"tone":"wait","title":"Waiting for the coach to confirm","body":"We’ll text and email you as soon as"""
    """ they do."},"head_noshow":{"tone":"bad","title":"Marked as a no-show","body":null},"head_declined":{"tone":"bad","title":"Not booked","body":"Check th"""
    '''e coach’s page for other times."},"head_cardafter":{"tone":"good","title":"Booked; you’ll be charged afterwards","body":null},"span":{"days":"Mondays"'''
    ""","range":"Jun 1–8"},"series":"Mondays, Jun 1–8 · 2 lessons · $40 each","series_free":"Mondays, Jun 1 · 1 lessons · free","paying_card_daybefore":"payi"""
    """ng by card, charged the day before each lesson","paying_cash":"paying in cash","fill":"Maya is booked with Alex · Jun 1"}
"""
)


def _dt(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _base(**changes: Any) -> MoneyRow:
    c: dict[str, Any] = dict(changes)
    return {
        "playerName": c.get("playerName", "Maya Chen"),
        "payerName": c.get("payerName", "Li Chen"),
        "payMethod": c.get("payMethod", "card"),
        "paymentStatus": c.get("paymentStatus", "paid"),
        "priceCents": c.get("priceCents", 4000),
        "sentCents": c.get("sentCents"),
        "sentMethod": c.get("sentMethod"),
        "sentAt": c.get("sentAt"),
        "notReceivedAt": c.get("notReceivedAt"),
        "cardLeftCents": c.get("cardLeftCents", 4000),
        "cardTiming": c.get("cardTiming"),
    }


def test_no_show_texts() -> None:
    got = {
        "paid_nofee": confirm_svc.no_show_confirm_text(_base(), {"cardTiming": None}, 0),
        "paid_fee": confirm_svc.no_show_confirm_text(_base(), {"cardTiming": None}, 50),
        "paid_fullfee": confirm_svc.no_show_confirm_text(_base(), {"cardTiming": None}, 100),
        "credit_fee": confirm_svc.no_show_confirm_text(_base(paymentStatus="credit"), {"cardTiming": None}, 50),
        "credit_nofee": confirm_svc.no_show_confirm_text(_base(paymentStatus="credit"), {"cardTiming": None}, 0),
        "due_nofee": confirm_svc.no_show_confirm_text(_base(paymentStatus="due", payMethod="venmo"), {"cardTiming": None}, 0),
        "due_cash_fee": confirm_svc.no_show_confirm_text(_base(paymentStatus="due", payMethod="cash"), {"cardTiming": None}, 25),
        "due_cardafter": confirm_svc.no_show_confirm_text(_base(paymentStatus="due", payMethod="card", cardTiming="after_session"), {"cardTiming": None}, 25),
        "claimed": confirm_svc.no_show_confirm_text(
            _base(paymentStatus="due", payMethod="venmo", sentCents=4000, sentMethod="venmo", sentAt=_dt("2026-05-01T10:00:00Z")),
            {"cardTiming": None},
            25,
        ),
        "external": confirm_svc.no_show_confirm_text(_base(paymentStatus="paid_external", payMethod="zelle"), {"cardTiming": None}, 25),
        "other": confirm_svc.no_show_confirm_text(_base(paymentStatus="waived"), {"cardTiming": None}, 25),
    }
    want = {key[7:]: EXPECTED[key] for key in EXPECTED if key.startswith("noshow_")}
    assert got == want


def test_money_lines() -> None:
    rows = [
        _base(payerName="Li Chen", paymentStatus="paid", priceCents=4000, cardLeftCents=4000),
        _base(playerName="Noah Kim", payerName="Noah Kim", paymentStatus="due", payMethod="venmo", priceCents=3000),
        _base(playerName="Zoe Park", payerName="Li Chen", paymentStatus="due", payMethod="cash", priceCents=2000),
    ]
    assert confirm_svc.money_lines(rows) == EXPECTED["money_mixed"]
    many = [
        _base(playerName=f"Kid{i} Last", payerName="Li Chen", paymentStatus="paid", priceCents=1000 * (i + 1), cardLeftCents=1000 * (i + 1)) for i in range(4)
    ]
    assert confirm_svc.money_lines(many) == EXPECTED["money_many_paid"]
    unpaid = [
        _base(playerName="A One", payerName="A One", paymentStatus="due", payMethod="cash", priceCents=1000),
        _base(playerName="B Two", payerName="B Two", paymentStatus="due", payMethod="cash", priceCents=1000),
    ]
    assert confirm_svc.money_lines(unpaid) == EXPECTED["money_unpaid_some"]


def test_remove_texts() -> None:
    assert (
        confirm_svc.remove_confirm_text(
            _base(paymentStatus="due", payMethod="venmo", payerName="Li Chen", sentCents=4000, sentMethod="venmo", sentAt=_dt("2026-05-01T10:00:00Z"))
        )
        == EXPECTED["remove_claim"]
    )
    assert confirm_svc.remove_confirm_text(_base(payerName="Li Chen")) == EXPECTED["remove_card"]
    assert confirm_svc.remove_confirm_text(_base(paymentStatus="credit")) == EXPECTED["remove_credit"]
    assert confirm_svc.remove_confirm_text(_base(paymentStatus="due", payMethod="cash")) == EXPECTED["remove_nothing"]


def _session() -> SessionView:
    out: SessionView = {
        "id": "ses_test",
        "offeringId": "off_test",
        "providerId": "pro_test",
        "providerUserId": "usr_test",
        "providerSlug": "alex",
        "providerName": "Alex Rivera",
        "kind": "private",
        "title": "Private lesson",
        "description": None,
        "discipline": None,
        "audience": "adults",
        "visibility": "public",
        "startsAt": _dt("2026-06-02T02:00:00Z"),
        "endsAt": _dt("2026-06-02T03:00:00Z"),
        "timezone": "America/Los_Angeles",
        "capacity": 1,
        "priceCents": 4000,
        "methods": ["card", "venmo", "cash"],
        "cardTiming": None,
        "takesCards": True,
        "acceptsCredits": False,
        "levelSystem": None,
        "levelMin": None,
        "levelMax": None,
        "levelTiers": None,
        "status": "scheduled",
        "oneTime": True,
        "offeringStatus": "active",
        "started": False,
        "cancelReason": None,
        "courtStatus": "unknown",
        "courtConfirmation": None,
        "courtId": None,
        "locationName": None,
        "locationAddress": None,
        "locationNote": None,
        "courtBookingUrl": None,
        "courtBookingNote": None,
        "note": None,
        "seatsTaken": 0,
        "waitlistCount": 0,
        "requestedCount": 0,
        "invitedCount": 0,
        "eventId": None,
        "optionId": None,
        "eventTitle": None,
        "cancelWindowHours": 24,
        "lateCancelFeePct": 0,
        "noShowFeePct": 0,
    }
    return out


def _booking(**changes: Any) -> Booking:
    c: dict[str, Any] = dict(changes)
    return {
        "id": "bkg_test",
        "sessionId": "ses_test",
        "offeringId": "off_test",
        "providerId": "pro_test",
        "playerId": "ply_test",
        "playerName": "Maya Chen",
        "bookedByUserId": "usr_test",
        "status": c.get("status", "confirmed"),
        "paymentStatus": c.get("paymentStatus", "due"),
        "payMethod": c.get("payMethod", "cash"),
        "cardTiming": c.get("cardTiming"),
        "priceCents": 4000,
        "processingFeeCents": 0,
        "packagePurchaseId": None,
        "holdExpiresAt": c.get("holdExpiresAt"),
        "offerExpiresAt": c.get("offerExpiresAt"),
        "waitlistedAt": c.get("waitlistedAt"),
        "createdAt": _dt("2026-05-01T10:00:00Z"),
    }


def _ask(
    failed_at: datetime | None = None,
    card_due_cents: int | None = None,
    or_card: OrCard | None = None,
) -> HeadlineAsk:
    return HeadlineAsk(
        player_is_booker=None,
        claim_text=None,
        wait_text=None,
        request_text=None,
        card_due_cents=card_due_cents,
        or_card=or_card,
        failed_at=failed_at,
        owed_cents=None,
    )


def test_headlines() -> None:
    session = _session()
    assert headline_svc.booking_headline(_booking(), session, _ask()) == EXPECTED["head_cash"]
    assert headline_svc.booking_headline(_booking(status="held", holdExpiresAt=_dt("2026-05-20T01:00:00Z")), session, _ask()) == EXPECTED["head_held"]
    assert headline_svc.booking_headline(_booking(status="invited", offerExpiresAt=_dt("2026-05-20T01:00:00Z")), session, _ask()) == EXPECTED["head_invited"]
    assert headline_svc.booking_headline(_booking(paymentStatus="failed"), session, _ask(failed_at=_dt("2026-05-20T01:00:00Z"))) == EXPECTED["head_failed"]
    assert (
        headline_svc.booking_headline(
            _booking(paymentStatus="failed"),
            session,
            _ask(
                failed_at=None,
                card_due_cents=4300,
                or_card={"plainCents": 4000, "how": "Pay $40 in cash or Venmo instead of $43 by card"},
            ),
        )
        == EXPECTED["head_failed_orcard"]
    )
    assert headline_svc.booking_headline(_booking(status="expired", paymentStatus="refunded"), session, _ask()) == EXPECTED["head_expired"]
    assert (
        headline_svc.booking_headline(_booking(status="expired", paymentStatus="refunded", waitlistedAt=_dt("2026-05-19T01:00:00Z")), session, _ask())
        == EXPECTED["head_expired_wait"]
    )
    assert headline_svc.booking_headline(_booking(status="cancelled", paymentStatus="refunded"), session, _ask()) == EXPECTED["head_cancelled"]
    assert headline_svc.booking_headline(_booking(status="waitlisted"), session, _ask()) == EXPECTED["head_wait"]
    assert headline_svc.booking_headline(_booking(status="requested"), session, _ask()) == EXPECTED["head_request"]
    assert headline_svc.booking_headline(_booking(status="no_show"), session, _ask()) == EXPECTED["head_noshow"]
    assert headline_svc.booking_headline(_booking(status="declined"), session, _ask()) == EXPECTED["head_declined"]
    assert headline_svc.booking_headline(_booking(payMethod="card", cardTiming="after_session"), session, _ask()) == EXPECTED["head_cardafter"]


def test_series_texts() -> None:
    assert span_svc.span_text([{"startsAt": _dt("2026-06-01T18:00:00Z")}, {"startsAt": _dt("2026-06-08T18:00:00Z")}], "America/Los_Angeles") == EXPECTED["span"]
    assert (
        span_svc.series_line([{"startsAt": _dt("2026-06-01T18:00:00Z")}, {"startsAt": _dt("2026-06-08T18:00:00Z")}], "America/Los_Angeles", 4000)
        == EXPECTED["series"]
    )
    assert span_svc.series_line([{"startsAt": _dt("2026-06-01T18:00:00Z")}], "America/Los_Angeles", 0) == EXPECTED["series_free"]
    assert span_svc.paying_text({"payMethod": "card", "paymentStatus": "due", "cardTiming": "day_before"}) == EXPECTED["paying_card_daybefore"]
    assert span_svc.paying_text({"payMethod": "cash", "paymentStatus": "due", "cardTiming": None}) == EXPECTED["paying_cash"]
    assert confirmation_svc.fill_line("{child} is booked with {coach} · {when}", {"child": "Maya", "coach": "Alex", "when": "Jun 1"}) == EXPECTED["fill"]


class _StubDb:
    async def query(self, sql: str, params: Sequence[Any] = ()) -> list[Row]:
        assert "count(*)::int + 1 AS n" in sql
        return [{"n": 3}]


async def test_waitlist_text() -> None:
    booking = _booking(status="waitlisted", payMethod="cash", waitlistedAt=_dt("2026-05-01T10:00:00Z"))
    got = await detail_svc._waitlist_text(_StubDb(), booking, _session())
    assert got == (
        "#3 on the waitlist. If a spot opens, we’ll book you and text you; then pay Alex $40 in cash. The waitlist closes when it starts (Mon, Jun 1, 7:00 PM)."
    )
