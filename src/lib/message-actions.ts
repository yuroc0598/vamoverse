export const REACTION_EMOJI = ['👍', '❤️', '😂', '👏', '🎾', '😮'] as const

export type ReactionEmoji = (typeof REACTION_EMOJI)[number]

export type { MessageCan, MessageQuote, MessageReaction } from '@/api/types.gen'
import type { MessageCan } from '@/api/types.gen'

export type MessageAction = 'quote' | 'copy' | 'edit' | 'delete' | 'report' | 'pin'

export function hasMenu(can: MessageCan, msg: { kind: string; body: string; deleted?: boolean | null }): boolean {
  if (can.quote || can.react || can.edit || can.delete || can.report || can.pin) return true
  return msg.kind !== 'system' && msg.body.trim() !== '' && !msg.deleted
}

export function menuActions(can: MessageCan): MessageAction[] {  const actions: MessageAction[] = []
  if (can.quote) actions.push('quote')
  actions.push('copy')
  if (can.edit) actions.push('edit')
  if (can.delete) actions.push('delete')
  if (can.report) actions.push('report')
  if (can.pin) actions.push('pin')
  return actions
}

export function deleteConfirmCopy(group: boolean, peerFirst: string): { title: string; body: string } {
  return {
    title: 'Delete this message?',
    body: group ? 'It’s deleted for everyone in this chat.' : `It’s deleted for you and ${peerFirst}.`,
  }
}

export function showReactionCount(count: number): boolean {
  return count >= 2
}
