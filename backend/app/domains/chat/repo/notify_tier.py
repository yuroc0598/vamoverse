def muted_sql(member: str) -> str:
    return f"({member}.muted_at IS NOT NULL OR ({member}.mute_until IS NOT NULL AND {member}.mute_until > now()))"


def notify_tier_sql(member: str) -> str:
    return f"(CASE WHEN {muted_sql(member)} THEN 'mute' ELSE {member}.notify_tier END)"


def mute_choice_sql(member: str) -> str:
    return (
        f"(CASE WHEN {member}.muted_at IS NOT NULL THEN 'always' WHEN {member}.mute_until IS NOT NULL"
        f" AND {member}.mute_until > now() THEN {member}.mute_choice END)"
    )


def mute_until_sql(member: str) -> str:
    return f"(CASE WHEN {member}.mute_until IS NOT NULL AND {member}.mute_until > now() THEN {member}.mute_until END)"


def announcement_sql(message: str) -> str:
    return f"EXISTS (SELECT 1 FROM chat_group_announcements ga WHERE ga.message_id = {message}.id)"


def mentions_me_sql(message: str, member: str) -> str:
    return (
        f"EXISTS (SELECT 1 FROM chat_message_mentions mm WHERE mm.message_id = {message}.id"
        f" AND mm.conversation_id = {message}.conversation_id AND mm.mentioned_user_id = {member}.user_id)"
    )


def arrival_eligible_sql(message: str, member: str) -> str:
    return f"""(CASE {member}.notify_tier
  WHEN 'all' THEN true
  WHEN 'updates' THEN ({message}.kind = 'update' OR {announcement_sql(message)})
  ELSE ({announcement_sql(message)} OR {mentions_me_sql(message, member)}) END)"""
