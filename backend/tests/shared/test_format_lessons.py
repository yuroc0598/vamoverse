from __future__ import annotations

import app.shared.format_lessons
from tests.shared._codec import run_table

CALLS = {
    "presentedKind": app.shared.format_lessons.presented_kind,
    "kindNoun": app.shared.format_lessons.kind_noun,
    "levelLabel": app.shared.format_lessons.level_label,
    "coachSeatsLabel": app.shared.format_lessons.coach_seats_label,
    "seatsLabel": app.shared.format_lessons.seats_label,
    "policyLabel": app.shared.format_lessons.policy_label,
    "paymentLabel": app.shared.format_lessons.payment_label,
    "certificationLabel": app.shared.format_lessons.certification_label,
    "ratingValueText": app.shared.format_lessons.rating_value_text,
    "ratingLabel": app.shared.format_lessons.rating_label,
    "levelLimitLabel": app.shared.format_lessons.level_limit_label,
    "windowText": app.shared.format_lessons.window_text,
    "monthLabel": app.shared.format_lessons.month_label,
}


def test_format_lessons_vectors():
    run_table(CALLS, "format_lessons")
