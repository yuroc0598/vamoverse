import { createHmac } from 'crypto'
import { secret } from '../../config'

const REF_LENGTH = 22
export const MEMBER_REF_FORMAT = /^[A-Za-z0-9_-]{22}$/

export function memberRef(conversationId: string, viewerUserId: string, memberUserId: string): string {
  return createHmac('sha256', secret('LINK_SECRET')).update(`adult-group-member:v1:${conversationId}:${viewerUserId}:${memberUserId}`).digest('base64url').slice(0, REF_LENGTH)
}
