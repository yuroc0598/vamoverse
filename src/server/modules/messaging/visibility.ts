export const VIEWER_AUDIENCE_SQL = (viewer: string, provider: string) => `(CASE WHEN ${viewer} = ${provider}.user_id THEN 'coach' ELSE 'others' END)`

export const UPDATE_VISIBLE_SQL = (message: string, viewer: string, conversation: string, provider: string) => `(${message}.kind <> 'update'
  OR ${message}.recipient_user_id = ${viewer}
  OR (${message}.recipient_user_id IS NULL AND ${message}.audience = ${VIEWER_AUDIENCE_SQL(viewer, provider)}
    AND (${viewer} = ${provider}.user_id OR NOT EXISTS (SELECT 1 FROM provider_blocks vb WHERE vb.provider_id = ${conversation}.provider_id AND vb.user_id = ${viewer}))))`
