import { CHAT_UPDATE_COPY, CHAT_UPDATE_KINDS } from '@/lib/format'

export const VIEWER_AUDIENCE_SQL = (viewer: string, provider: string) => `(CASE WHEN ${viewer} = ${provider}.user_id THEN 'coach' ELSE 'others' END)`

export const GROUP_UPDATE_KINDS_SQL = `(${CHAT_UPDATE_KINDS.filter((kind) => CHAT_UPDATE_COPY[kind].scope === 'group').map((kind) => `'${kind}'`).join(', ')})`

export const TARGETED_GROUP_UPDATE_SQL = (message: string, viewer: string, conversation: string, provider: string) => `(${message}.update_kind IN ${GROUP_UPDATE_KINDS_SQL}
    AND ${message}.recipient_user_id = ${viewer} AND ${message}.audience = 'others' AND ${viewer} <> ${provider}.user_id
    AND EXISTS (SELECT 1 FROM conversation_members tm WHERE tm.conversation_id = ${conversation}.id AND tm.user_id = ${viewer} AND tm.left_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM provider_blocks tb WHERE tb.provider_id = ${conversation}.provider_id AND tb.user_id = ${viewer})
    AND NOT EXISTS (SELECT 1 FROM user_blocks ub WHERE (ub.blocker_user_id = ${provider}.user_id AND ub.blocked_user_id = ${viewer}) OR (ub.blocker_user_id = ${viewer} AND ub.blocked_user_id = ${provider}.user_id))
    AND NOT EXISTS (SELECT 1 FROM provider_blocks rb JOIN providers rp ON rp.id = rb.provider_id WHERE rp.user_id = ${viewer} AND rb.user_id = ${provider}.user_id))`

export const UPDATE_VISIBLE_SQL = (message: string, viewer: string, conversation: string, provider: string) => `(${message}.kind <> 'update'
  OR (${message}.update_kind NOT IN ${GROUP_UPDATE_KINDS_SQL} AND ${message}.recipient_user_id = ${viewer})
  OR ${TARGETED_GROUP_UPDATE_SQL(message, viewer, conversation, provider)}
  OR (${message}.recipient_user_id IS NULL AND ${message}.audience = ${VIEWER_AUDIENCE_SQL(viewer, provider)}
    AND (${viewer} = ${provider}.user_id OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = ${conversation}.provider_id AND vb.user_id = ${viewer}))))`
