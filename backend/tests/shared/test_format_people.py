from __future__ import annotations

import app.shared.format_people
from tests.shared._codec import run_table

CALLS = {
    "markPaidConfirm": app.shared.format_people.mark_paid_confirm,
    "lessonWhat": app.shared.format_people.lesson_what,
    "studentComingUpTitle": app.shared.format_people.student_coming_up_title,
    "comingUpTitle": app.shared.format_people.coming_up_title,
    "notPaidTodo": app.shared.format_people.not_paid_todo,
    "upcomingText": app.shared.format_people.upcoming_text,
    "toldWho": app.shared.format_people.told_who,
    "threadDetailsLabel": app.shared.format_people.thread_details_label,
}


def test_format_people_vectors():
    run_table(CALLS, "format_people")
