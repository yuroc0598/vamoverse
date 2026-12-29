from __future__ import annotations

import pytest

from app.domains.bookings.service.headline import booking_headline
from app.domains.bookings.types import HeadlineAsk

AT = "2026-12-02T02:00:00.000Z"
SESSION = {"timezone": "America/Los_Angeles", "providerName": "Alex Rivera", "cancelWindowHours": 24}
BASE = {"status": "confirmed", "paymentStatus": "paid", "payMethod": "card", "cardTiming": "at_booking", "holdExpiresAt": None, "offerExpiresAt": None}
ASK = HeadlineAsk(player_is_booker=True, claim_text=None, wait_text=None, request_text=None, card_due_cents=None, or_card=None, failed_at=None, owed_cents=None)

CASES = [
    ({}, {"tone": "good", "title": "You’re booked", "body": None}),
    (
        {"paymentStatus": "due", "payMethod": "card", "cardTiming": "after_session"},
        {"tone": "good", "title": "Booked; you’ll be charged afterwards", "body": None},
    ),
    (
        {"paymentStatus": "failed", "priceCents": 9000, "processingFeeCents": 300},
        {"tone": "bad", "title": "Card didn’t go through · $93 to pay", "body": "Pay $93 with another card, or pay Alex another way."},
    ),
    (
        {"status": "attended", "paymentStatus": "due", "payMethod": "cash", "cardTiming": None},
        {"tone": "wait", "title": "Done · pay Alex Rivera", "body": None},
    ),
    (
        {"status": "attended", "paymentStatus": "failed", "priceCents": 9000, "processingFeeCents": 300},
        {"tone": "bad", "title": "Card didn’t go through · $93 to pay", "body": "Pay $93 with another card, or pay Alex another way."},
    ),
    ({"status": "held", "holdExpiresAt": AT}, {"tone": "wait", "title": "Finish paying to confirm", "body": "Your spot is held until Tue, Dec 1, 6:00 PM."}),
    (
        {"status": "held", "payMethod": "card", "cardTiming": "after_session"},
        {"tone": "wait", "title": "Save a card to confirm", "body": "Your spot is held until soon."},
    ),
    ({"status": "held"}, {"tone": "wait", "title": "Finish paying to confirm", "body": "Your spot is held until soon."}),
    ({"status": "offered", "offerExpiresAt": AT}, {"tone": "wait", "title": "A spot opened for you", "body": "Take it by Tue, Dec 1, 6:00 PM."}),
    ({"status": "invited", "offerExpiresAt": AT}, {"tone": "wait", "title": "Alex Rivera added you", "body": "Confirm by Tue, Dec 1, 6:00 PM."}),
    (
        {"status": "requested"},
        {"tone": "wait", "title": "Waiting for the coach to confirm", "body": "We’ll text and email you as soon as they do."},
    ),
    (
        {"status": "waitlisted"},
        {"tone": "wait", "title": "You’re on the waitlist", "body": "If a spot opens we’ll let you know right away. Nothing is charged until then."},
    ),
    ({"status": "no_show"}, {"tone": "bad", "title": "Marked as a no-show", "body": None}),
    ({"status": "declined"}, {"tone": "bad", "title": "Not booked", "body": "Check the coach’s page for other times."}),
    (
        {"status": "expired", "paymentStatus": "refunded", "waitlistedAt": AT},
        {"tone": "bad", "title": "This hold expired", "body": "The spot was taken; you were refunded in full."},
    ),
    ({"status": "expired", "paymentStatus": "none"}, {"tone": "bad", "title": "This spot isn’t held any more.", "body": "Book again any time."}),
    ({"status": "cancelled", "paymentStatus": "refunded"}, {"tone": "bad", "title": "Cancelled", "body": "Refunded."}),
    ({"status": "late_cancelled", "paymentStatus": "paid"}, {"tone": "bad", "title": "Cancelled", "body": None}),
]


@pytest.mark.parametrize(("overrides", "want"), CASES)
def test_headline_covers_every_status(overrides: dict, want: dict) -> None:
    assert booking_headline({**BASE, **overrides}, SESSION, ASK) == want


def test_headline_due_venmo_names_coach_without_body() -> None:
    session = {**SESSION, "startsAt": "2020-01-01T00:00:00.000Z", "endsAt": "2020-01-01T01:00:00.000Z"}
    assert booking_headline({**BASE, "paymentStatus": "due", "payMethod": "venmo", "cardTiming": None}, session, ASK) == {
        "tone": "wait",
        "title": "You’re booked · pay Alex Rivera",
        "body": None,
    }
