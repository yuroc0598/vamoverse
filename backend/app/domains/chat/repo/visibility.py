from app.shared.wording import CHAT_UPDATE_COPY, CHAT_UPDATE_KINDS

GROUP_UPDATE_KINDS_SQL = f"({', '.join(repr(kind) for kind in CHAT_UPDATE_KINDS if CHAT_UPDATE_COPY[kind]['scope'] == 'group')})"


def viewer_audience_sql(viewer: str, provider: str) -> str:
    return f"(CASE WHEN {viewer} = {provider}.user_id THEN 'coach' ELSE 'others' END)"


def targeted_group_update_sql(message: str, viewer: str, conversation: str, provider: str, left: bool = False) -> str:
    still = "" if left else " AND tm.left_at IS NULL"
    return (
        f"({message}.update_kind IN {GROUP_UPDATE_KINDS_SQL}\n"
        f"    AND {message}.recipient_user_id = {viewer} AND {message}.audience = 'others'"
        f" AND {viewer} <> {provider}.user_id\n"
        f"    AND EXISTS (SELECT 1 FROM conversation_members tm WHERE tm.conversation_id = {conversation}.id"
        f" AND tm.user_id = {viewer}{still})\n"
        f"    AND NOT EXISTS (SELECT 1 FROM provider_blocks tb WHERE tb.provider_id = {conversation}.provider_id"
        f" AND tb.user_id = {viewer})\n"
        f"    AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = {provider}.user_id"
        f" AND ub.blocked_user_id = {viewer}) OR (ub.blocker_user_id = {viewer} AND ub.blocked_user_id = {provider}.user_id))\n"
        f"    AND NOT EXISTS (SELECT 1 FROM provider_blocks rb JOIN providers rp ON rp.id = rb.provider_id"
        f" WHERE rp.user_id = {viewer} AND rb.user_id = {provider}.user_id))"
    )


def cohost_unread_sql(message: str, viewer: str) -> str:
    return (
        f"({message}.update_kind IS DISTINCT FROM 'cohost_invite'\n"
        f"         OR NOT EXISTS (SELECT 1 FROM event_hosts h WHERE h.id = {message}.subject_id AND h.invited_by_user_id = {viewer}))"
    )


def update_visible_sql(message: str, viewer: str, conversation: str, provider: str, left: bool = False) -> str:
    return (
        f"({message}.kind <> 'update'\n"
        f"  OR ({message}.update_kind NOT IN {GROUP_UPDATE_KINDS_SQL} AND {message}.recipient_user_id = {viewer})\n"
        f"  OR {targeted_group_update_sql(message, viewer, conversation, provider, left)}\n"
        f"  OR ({message}.recipient_user_id IS NULL AND {message}.audience = {viewer_audience_sql(viewer, provider)}\n"
        f"    AND ({viewer} = {provider}.user_id OR NOT EXISTS (SELECT 1 FROM provider_blocks vb"
        f" WHERE vb.provider_id = {conversation}.provider_id AND vb.user_id = {viewer}))))"
    )
