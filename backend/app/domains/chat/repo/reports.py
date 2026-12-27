from __future__ import annotations

from typing import TYPE_CHECKING

from app.domains.chat.repo.threads import host_sql, member_current_sql

if TYPE_CHECKING:
    from app.domains.chat.types import ThreadKind

LEGACY_REPORT = """INSERT INTO message_reports (id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5)"""

LEGACY_COACH_REPORT = (
    """INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason) VALUES ($1, $2, $3, $4, $5, $6)"""
)

EXISTING_REPORT = """SELECT id FROM message_reports WHERE conversation_id = $1 AND reporter_user_id = $2 AND reported_user_id = $3 AND target_type = 'user'"""

LEGACY_V3_REPORT = """INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason, status, client_shape) VALUES ($1, $2, $3, $4, $5, $6, 'pending', 'legacy')"""

V3_REPORT = """INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, reason, status) VALUES ($1, $2, $3, $4, $5, $6, 'pending')"""

EVIDENCE_ROWS = """SELECT id, body, sender_user_id AS sender FROM messages WHERE conversation_id = $1 AND id = ANY($2::text[])"""

ADD_EVIDENCE = """INSERT INTO message_report_evidence (report_id, message_id, body) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING"""


def group_report_eligible_from(kind: ThreadKind, now: str) -> str:
    return f"""FROM conversations c LEFT JOIN providers pr ON pr.id = c.provider_id
  WHERE c.id = $1 AND c.archived_at IS NULL AND c.kind NOT IN ('direct', 'pair') AND {member_current_sql(kind, now)}
    AND NOT {host_sql("$2")} AND c.owner_user_id IS DISTINCT FROM $2"""


def group_report_insert(kind: ThreadKind) -> str:
    return f"""INSERT INTO message_reports (id, provider_id, conversation_id, reporter_user_id, reported_user_id, target_type, reason)
  SELECT $3::text, c.provider_id, c.id, $2::text, NULL, 'group_conversation', $4::text
  {group_report_eligible_from(kind, "$5")}
  ON CONFLICT (conversation_id, reporter_user_id) WHERE target_type = 'group_conversation' AND conversation_id IS NOT NULL DO NOTHING
  RETURNING id"""


def group_report_standing_sql(kind: ThreadKind) -> str:
    return f"""SELECT EXISTS (SELECT 1 FROM message_reports r WHERE r.conversation_id = c.id AND r.reporter_user_id = $2 AND r.target_type = 'group_conversation') AS duplicate
  {group_report_eligible_from(kind, "$3")}"""
