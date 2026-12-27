from __future__ import annotations

from typing import TYPE_CHECKING

from app.domains.chat.repo.called_off import readable_sql, reads_sql, stays_history_sql
from app.domains.chat.repo.notify_tier import mute_choice_sql, mute_until_sql, muted_sql, notify_tier_sql
from app.domains.chat.repo.visibility import update_visible_sql

if TYPE_CHECKING:
    from app.domains.chat.types import ThreadKind

IN_GROUP = "(b.status IN ('confirmed','attended','no_show') OR (b.status = 'cancelled' AND s.status = 'cancelled'))"

OPEN_REG = "(r.status = 'confirmed' OR (r.status = 'cancelled' AND e.status = 'cancelled'))"


def _active(player: str, provider: str) -> str:
    return f"EXISTS (SELECT 1 FROM clients cl WHERE cl.player_id = {player} AND cl.provider_id = {provider} AND cl.status = 'active')"


def upcoming_booking(now: str) -> str:
    return f"b.status IN ('confirmed','invited','requested','held','offered') AND s.status = 'scheduled' AND s.starts_at > {now}"


def upcoming_reg(now: str) -> str:
    return (
        "r.status IN ('held','confirmed','waitlisted','offered')"
        f" AND e.status = 'published' AND (SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > {now}"
    )


def past_part_sql(now: str = "now()") -> str:
    return (
        "CASE c.kind\n"
        "    WHEN 'offering' THEN CASE WHEN c.session_id IS NOT NULL\n"
        f"      THEN COALESCE((SELECT s.status <> 'scheduled' OR s.ends_at < {now}"
        " FROM sessions s WHERE s.id = c.session_id), true)\n"
        f"      ELSE NOT EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = c.offering_id"
        f" AND s.status = 'scheduled' AND s.ends_at > {now}) END\n"
        f"    WHEN 'event' THEN (SELECT e.status IN ('cancelled', 'completed')"
        f" OR COALESCE((SELECT max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) < {now}, false)"
        " FROM events e WHERE e.id = c.event_id)\n"
        "    ELSE false END"
    )


SHOWN_SQL = (
    "(cm.hidden_at IS NULL\n"
    "  OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id"
    f" AND m.created_at > cm.hidden_at AND {readable_sql('m', 'cm', 'c', 'pr')}))"
)


def host_sql(user: str) -> str:
    return (
        f"COALESCE({user} = pr.user_id OR (c.kind = 'event'"
        f" AND EXISTS (SELECT 1 FROM event_hosts h WHERE h.event_id = c.event_id AND h.user_id = {user}"
        " AND h.status = 'accepted'))"
        f" OR (c.kind = 'adult_group' AND {user} = c.owner_user_id), false)"
    )


def qualifying_sql(kind: ThreadKind, child_sources_only: bool = False, now: str = "now()") -> str | None:
    if kind == "offering":
        return (
            "SELECT b.booked_by_user_id AS u, max(b.created_at) AS since FROM conversations c\n"
            "      JOIN bookings b ON b.offering_id = c.offering_id"
            " AND (c.session_id IS NULL OR b.session_id = c.session_id) JOIN sessions s ON s.id = b.session_id"
            + (" JOIN players cp ON cp.id = b.player_id" if child_sources_only else "")
            + f"\n      WHERE c.id = $1 AND {IN_GROUP}"
            f" AND ({_active('b.player_id', 'c.provider_id')} OR {upcoming_booking(now)})"
            + (" AND cp.guardian_user_id = b.booked_by_user_id" if child_sources_only else "")
            + " GROUP BY 1"
        )
    if kind == "event":
        hosts = (
            ""
            if child_sources_only
            else (
                "SELECT h.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c"
                " JOIN event_hosts h ON h.event_id = c.event_id\n"
                "      WHERE c.id = $1 AND h.status = 'accepted' AND h.user_id IS NOT NULL\n"
                "      UNION ALL\n"
                "      "
            )
        )
        return (
            f"{hosts}SELECT r.booked_by_user_id{' AS u' if child_sources_only else ''},"
            f" max(r.created_at){' AS since' if child_sources_only else ''} FROM conversations c"
            " JOIN event_registrations r ON r.event_id = c.event_id JOIN events e ON e.id = r.event_id"
            + (" JOIN players cp ON cp.id = r.player_id" if child_sources_only else "")
            + f"\n      WHERE c.id = $1 AND {OPEN_REG}"
            f" AND ({_active('r.player_id', 'e.creator_provider_id')} OR {upcoming_reg(now)} OR e.status = 'cancelled')"
            + (" AND cp.guardian_user_id = r.booked_by_user_id" if child_sources_only else "")
            + " GROUP BY 1"
        )
    if kind == "group":
        return (
            "SELECT COALESCE(p.user_id, p.guardian_user_id) AS u, max(gm.added_at) AS since FROM conversations c\n"
            "      JOIN student_group_members gm ON gm.group_id = c.group_id JOIN players p ON p.id = gm.player_id\n"
            f"      WHERE c.id = $1{' AND p.guardian_user_id IS NOT NULL' if child_sources_only else ''}"
            f" AND ({_active('p.id', 'c.provider_id')}"
            " OR EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id\n"
            f"        WHERE b.player_id = p.id AND b.provider_id = c.provider_id AND {upcoming_booking(now)})) GROUP BY 1"
        )
    if kind == "direct" or kind == "pair" or kind == "adult_group":
        return None
    raise AssertionError(f"Unhandled conversation kind: {kind}")


CONVO_SQL = (
    'SELECT c.id, c.kind, c.provider_id AS "providerId", pr.user_id AS "providerUserId",'
    ' pu.display_name AS "coachName", c.title,\n'
    '    c.direct_user_id AS "directUserId", c.offering_id AS "offeringId", c.event_id AS "eventId",'
    ' c.group_id AS "groupId", c.session_id AS "sessionId", c.owner_user_id AS "ownerUserId",'
    ' c.archived_at AS "archivedAt", c.mode,\n'
    '    c.pair_user_a AS "pairA", c.pair_user_b AS "pairB"\n'
    "  FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id LEFT JOIN users pu ON pu.id = pr.user_id"
)


def member_current_sql(kind: ThreadKind, now: str = "now()") -> str:
    active = "EXISTS (SELECT 1 FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND cm.left_at IS NULL)"
    sql = qualifying_sql(kind, False, now)
    if not sql:
        return active
    q = (
        "SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c"
        " JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1\n"
        f"    UNION ALL {sql}"
    )
    return f"{active} AND EXISTS (SELECT 1 FROM ({q}) q WHERE q.u = $2)"


USER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

EVENT_HOST = "SELECT 1 FROM event_hosts WHERE event_id = $1 AND user_id = $2 AND status = 'accepted'"

OFFERING_PROVIDER = 'SELECT provider_id AS "providerId" FROM offerings WHERE id = $1'

DIRECT_FIND = "SELECT id FROM conversations WHERE provider_id = $1 AND direct_user_id = $2 AND kind = 'direct'"

DIRECT_HAS_MESSAGES = "SELECT 1 FROM messages WHERE conversation_id = $1 LIMIT 1"

DIRECT_NAMES = 'SELECT u.display_name AS title, pr.user_id AS "providerUserId" FROM users u, providers pr WHERE u.id = $2 AND pr.id = $1'

INSERT_DIRECT = "INSERT INTO conversations (id, provider_id, kind, direct_user_id, title) VALUES ($1, $2, 'direct', $3, $4) ON CONFLICT DO NOTHING"

UPSERT_MEMBERS = (
    "INSERT INTO conversation_members (conversation_id, user_id) VALUES ($1, $2), ($1, $3)\n"
    "     ON CONFLICT (conversation_id, user_id) DO UPDATE SET left_at = NULL"
)

FAMILY_USER = 'SELECT COALESCE(guardian_user_id, user_id) AS "userId" FROM players WHERE id = $1'

INSERT_PAIR = "INSERT INTO conversations (id, kind, pair_user_a, pair_user_b, title) VALUES ($1, 'pair', $2, $3, '') ON CONFLICT DO NOTHING"

PAIR_FIND = "SELECT id FROM conversations WHERE kind = 'pair' AND pair_user_a = $1 AND pair_user_b = $2"

PROVIDERS_OF = 'SELECT user_id AS "userId", id AS "providerId" FROM providers WHERE user_id IN ($1, $2)'

START_REG = (
    'SELECT e.creator_provider_id AS "providerId", r.booked_by_user_id AS "bookerId" FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE '
    "r.id = $1"
)

INSERT_SESSION_THREAD = (
    "INSERT INTO conversations (id, provider_id, kind, offering_id, session_id, title, mode) VALUES ($1, $2, 'offering', $3, $4, $5, $6) ON CONFLICT DO NOTHING"
)

SESSION_FIND = "SELECT id FROM conversations WHERE session_id = $1 AND kind = 'offering'"

REPEATING_CHECK = "SELECT 1 FROM offerings WHERE id = $1 AND COALESCE(cardinality(repeat_weekdays), 0) > 0"

ARCHIVE_SESSION_CHATS = (
    "UPDATE conversations SET archived_at = now() WHERE kind = 'offering' AND session_id IS NOT NULL AND archived_at IS NULL\n"
    "     AND EXISTS (SELECT 1 FROM sessions s WHERE s.id = conversations.session_id AND s.ends_at < now() - make_interval(hours => 24)) RETURNING id"
)

EVENT_ROW = 'SELECT title, creator_provider_id AS "providerId", audience, kind FROM events WHERE id = $1'

GROUP_ROW = (
    "SELECT g.name, EXISTS (SELECT 1 FROM student_group_members gm JOIN players p ON p.id = gm.player_id WHERE gm.group_id = g.id AND p.guardian_user_id "
    "IS NOT NULL) AS juniors\n"
    "     FROM student_groups g WHERE g.id = $1 AND g.provider_id = $2"
)


def group_offering(o: str) -> str:
    return f"{o}.kind IN ('group', 'semi_private')"


def member_union_sql(sql: str) -> str:
    return (
        "SELECT pr.user_id AS u, '-infinity'::timestamptz AS since FROM conversations c"
        " JOIN providers pr ON pr.id = c.provider_id WHERE c.id = $1\n"
        f"    UNION ALL {sql}"
    )


def sync_leave_sql(q: str) -> str:
    return (
        "UPDATE conversation_members SET left_at = now(), left_by_sync = true"
        " WHERE conversation_id = $1 AND left_at IS NULL\n"
        f"       AND user_id NOT IN (SELECT u FROM ({q}) q WHERE u IS NOT NULL)"
        " AND NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = $1"
        " AND e.user_id = conversation_members.user_id AND e.state = 'added')"
    )


def decided_sql(child_sql: str | None) -> str:
    return (
        "COALESCE((SELECT d.show_name FROM chat_first_join d JOIN users du ON du.id = d.user_id"
        " JOIN conversations dc ON dc.id = $1\n"
        "      WHERE d.user_id = fm.u AND d.kind = dc.kind AND d.source_id = COALESCE(dc.offering_id, dc.event_id, dc.group_id)\n"
        "        AND du.adult_confirmed_at IS NOT NULL AND du.onboarded_at IS NOT NULL AND du.deleted_at IS NULL"
        " AND fm.first_since > '-infinity'::timestamptz\n"
        f"        {f'AND NOT EXISTS (SELECT 1 FROM ({child_sql}) cq WHERE cq.u = fm.u)' if child_sql else ''}), false)"
    )


def sync_insert_sql(q: str, decided: str) -> str:
    return (
        "INSERT INTO conversation_members (conversation_id, user_id, show_name)\n"
        f"     SELECT $1, fm.u, {decided} FROM (SELECT q.u, min(q.since) AS first_since FROM ({q}) q"
        " WHERE q.u IS NOT NULL GROUP BY q.u) fm\n"
        "     WHERE NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = $1 AND e.user_id = fm.u AND e.state = 'removed')\n"
        "     ON CONFLICT DO NOTHING"
    )


def sync_rejoin_sql(q: str) -> str:
    return (
        f"UPDATE conversation_members m SET left_at = NULL, left_by_sync = false FROM (SELECT u, max(since) AS since FROM ({q}) q"
        " GROUP BY u) q\n"
        "     WHERE m.conversation_id = $1 AND m.user_id = q.u AND m.left_at IS NOT NULL AND (m.left_by_sync OR q.since > m.left_at)"
        " AND NOT EXISTS (SELECT 1 FROM chat_thread_member_edits e WHERE e.conversation_id = $1 AND e.user_id = m.user_id AND e.state = 'removed')"
        f" AND NOT {stays_history_sql('m')}"
    )


def member_state_sql(who: str, more: str = "") -> str:
    return (
        f'SELECT {muted_sql("cm")} AS muted, {notify_tier_sql("cm")} AS "notifyTier",'
        f' {mute_until_sql("cm")} AS "muteUntil", {mute_choice_sql("cm")} AS "muteChoice"{more}\n'
        f"     FROM conversation_members cm WHERE cm.conversation_id = $1 AND cm.user_id = $2 AND {who}"
    )


MEMBER_STATE_SQL = member_state_sql("cm.left_at IS NULL")

READER_STATE_SQL = member_state_sql(reads_sql("cm"), ', cm.left_at AS "endedAt"')


def report_ok_sql(mcsql: str) -> str:
    return f"SELECT {mcsql} AS ok"


STANDING_SQL = (
    'SELECT count(*)::int AS "clientRows", count(*) FILTER (WHERE c.status = \'active\')::int AS "activeRows",\n'
    f"       EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.provider_id = $1 AND b.booked_by_user_id = $2"
    f" AND {upcoming_booking('$3')})\n"
    "       OR EXISTS (SELECT 1 FROM event_registrations r JOIN events e ON e.id = r.event_id\n"
    f"         WHERE e.creator_provider_id = $1 AND r.booked_by_user_id = $2 AND {upcoming_reg('$3')}) AS upcoming\n"
    "     FROM clients c JOIN players p ON p.id = c.player_id\n"
    "     WHERE c.provider_id = $1 AND (p.user_id = $2 OR p.guardian_user_id = $2)"
)


MISSING_THREADS_SQL = (
    f'SELECT o.id AS "offeringId", NULL AS "eventId" FROM offerings o JOIN providers pr ON pr.id = o.provider_id\n'
    f"     WHERE {group_offering('o')} AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.offering_id = o.id)\n"
    f"       AND EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = o.id AND {IN_GROUP}\n"
    "         AND (b.booked_by_user_id = $1 OR pr.user_id = $1))\n"
    "     UNION ALL\n"
    "     SELECT NULL, e.id FROM events e JOIN providers pr ON pr.id = e.creator_provider_id\n"
    "     WHERE e.status <> 'draft' AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.event_id = e.id AND c.kind = 'event')\n"
    f"       AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = e.id AND {OPEN_REG}\n"
    "         AND (r.booked_by_user_id = $1 OR pr.user_id = $1))"
)


LOAD_CONVO_SQL = f"{CONVO_SQL} WHERE c.id = $1"

LOAD_CONVOS_SQL = f"{CONVO_SQL} WHERE c.id = ANY($1::text[])"


def group_insert_sql(column: str) -> str:
    return f"INSERT INTO conversations (id, provider_id, kind, {column}, title, mode) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING"


def group_find_sql(column: str) -> str:
    return f"SELECT id FROM conversations WHERE {column} = $1 AND kind = $2 AND session_id IS NULL"


OFFERING_ROW_SQL = (
    f"SELECT o.title, o.audience FROM offerings o WHERE o.id = $1 AND o.provider_id = $2 AND COALESCE(cardinality(o.repeat_weekdays), 0) = 0"
    f" AND {group_offering('o')}"
)


PINS_SQL = (
    "SELECT p.id,\n"
    "       (SELECT m.id FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN providers pr ON pr.id = c.provider_id\n"
    "        WHERE m.id = COALESCE(p.message_id, (SELECT a.message_id FROM chat_group_announcements a WHERE a.id = p.announcement_id))"
    " AND m.conversation_id = p.conversation_id AND m.kind = 'text'\n"
    f'          AND {update_visible_sql("m", "$2::text", "c", "pr")}) AS "messageId",\n'
    '       p.origin_at AS "originAt"\n'
    "     FROM chat_group_pins p WHERE p.conversation_id = $1 ORDER BY p.origin_at ASC, p.id ASC LIMIT 20"
)
