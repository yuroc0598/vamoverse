from __future__ import annotations

from app.domains.chat.repo import notify_tier as notify_repo
from app.domains.chat.repo import threads as threads_repo
from app.domains.chat.repo import visibility as visibility_repo
from tests.shared._codec import run_table


def test_chat_sql_vectors():
    run_table(
        {
            "HOST_SQL": threads_repo.host_sql,
            "PAST_SQL": threads_repo.past_part_sql,
            "qualifyingSql": threads_repo.qualifying_sql,
            "memberCurrentSql": threads_repo.member_current_sql,
            "UPDATE_VISIBLE_SQL": visibility_repo.update_visible_sql,
            "VIEWER_AUDIENCE_SQL": visibility_repo.viewer_audience_sql,
            "TARGETED_GROUP_UPDATE_SQL": visibility_repo.targeted_group_update_sql,
            "MUTED_SQL": notify_repo.muted_sql,
            "NOTIFY_TIER_SQL": notify_repo.notify_tier_sql,
            "MUTE_CHOICE_SQL": notify_repo.mute_choice_sql,
            "MUTE_UNTIL_SQL": notify_repo.mute_until_sql,
            "ANNOUNCEMENT_SQL": notify_repo.announcement_sql,
            "MENTIONS_ME_SQL": notify_repo.mentions_me_sql,
            "ARRIVAL_ELIGIBLE_SQL": notify_repo.arrival_eligible_sql,
        },
        "chat_sql",
    )
