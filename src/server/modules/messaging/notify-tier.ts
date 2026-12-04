export type NotifyTier = 'all' | 'mentions' | 'updates'
export type MuteFor = '1h' | '8h' | '1w' | 'always'
export type MuteChoice = MuteFor | null

export const MUTE_INTERVALS: Record<Exclude<MuteFor, 'always'>, string> = { '1h': '1 hour', '8h': '8 hours', '1w': '7 days' }

export const MUTED_SQL = (member: string) => `(${member}.muted_at IS NOT NULL OR (${member}.mute_until IS NOT NULL AND ${member}.mute_until > now()))`

export const NOTIFY_TIER_SQL = (member: string) => `(CASE WHEN ${MUTED_SQL(member)} THEN 'mute' ELSE ${member}.notify_tier END)`

export const MUTE_CHOICE_SQL = (member: string) => `(CASE WHEN ${member}.muted_at IS NOT NULL THEN 'always' WHEN ${member}.mute_until IS NOT NULL AND ${member}.mute_until > now() THEN ${member}.mute_choice END)`

export const MUTE_UNTIL_SQL = (member: string) => `(CASE WHEN ${member}.mute_until IS NOT NULL AND ${member}.mute_until > now() THEN ${member}.mute_until END)`

export const ANNOUNCEMENT_SQL = (message: string) => `EXISTS (SELECT 1 FROM chat_group_announcements ga WHERE ga.message_id = ${message}.id)`

export const MENTIONS_ME_SQL = (message: string, member: string) => `EXISTS (SELECT 1 FROM chat_message_mentions mm WHERE mm.message_id = ${message}.id AND mm.conversation_id = ${message}.conversation_id AND mm.mentioned_user_id = ${member}.user_id)`

export const ARRIVAL_ELIGIBLE_SQL = (message: string, member: string) => `(CASE ${member}.notify_tier
  WHEN 'all' THEN true
  WHEN 'updates' THEN (${message}.kind = 'update' OR ${ANNOUNCEMENT_SQL(message)})
  ELSE (${ANNOUNCEMENT_SQL(message)} OR ${MENTIONS_ME_SQL(message, member)}) END)`

export const plainSendPushes = (tier: NotifyTier | 'mute', mentioned: boolean) => tier === 'all' || (tier === 'mentions' && mentioned)
