from app.domains.chat.repo.visibility import targeted_group_update_sql, update_visible_sql
from app.domains.events.repo.coverage import reg_days_sql


def called_off_sql(member: str) -> str:
    return (
        f"({member}.left_by_sync AND EXISTS (SELECT 1 FROM messages cl JOIN conversations cc ON cc.id = cl.conversation_id"
        " JOIN providers cp ON cp.id = cc.provider_id JOIN event_registrations cr ON cr.event_id = cc.event_id\n"
        "      AND cr.booked_by_user_id = cl.recipient_user_id AND cr.status = 'cancelled' AND cr.cancelled_at = cl.created_at"
        " JOIN event_options co ON co.id = cr.option_id\n"
        f"    WHERE cl.conversation_id = {member}.conversation_id AND cl.created_at = {member}.left_at AND cl.update_kind = 'camp_day_cancelled'"
        f" AND cl.subject_id = ANY({reg_days_sql('cr', 'co')})\n"
        f"      AND {targeted_group_update_sql('cl', f'{member}.user_id', 'cc', 'cp', left=True)}))"
    )


def reads_sql(member: str) -> str:
    return f"({member}.left_at IS NULL OR {called_off_sql(member)})"


def until_sql(message: str, member: str) -> str:
    return f"({member}.left_at IS NULL OR {message}.created_at <= {member}.left_at)"


def readable_sql(message: str, member: str, conversation: str, provider: str) -> str:
    return f"({update_visible_sql(message, f'{member}.user_id', conversation, provider, left=True)} AND {until_sql(message, member)})"


def stays_history_sql(member: str) -> str:
    return (
        f"({called_off_sql(member)} AND NOT EXISTS (SELECT 1 FROM conversations nc WHERE nc.id = {member}.conversation_id\n"
        f"      AND (EXISTS (SELECT 1 FROM event_registrations nr WHERE nr.event_id = nc.event_id AND nr.booked_by_user_id = {member}.user_id"
        " AND nr.status = 'confirmed')\n"
        f"        OR EXISTS (SELECT 1 FROM event_hosts nh WHERE nh.event_id = nc.event_id AND nh.user_id = {member}.user_id AND nh.status = 'accepted'))))"
    )
