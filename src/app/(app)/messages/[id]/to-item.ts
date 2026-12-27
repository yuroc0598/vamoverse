import type { MessageCan, MessageQuote, MessageReaction, MessageUpdate } from '@/api/types.gen'
import { parentOfLine } from '@/lib/date-chats'

export interface CardLocation { lat: number; lng: number; label?: string | null; address?: string | null }
export interface CardContact { playerId?: string | null; providerId?: string | null; name?: string | null; roleLine?: string | null; viewHref?: string | null }
export interface Item { id: string; kind: 'text' | 'system' | 'location' | 'contact'; senderName: string; senderPhotoUrl: string | null; body: string; createdAt: string; mine: boolean; fromCoach: boolean; senderShownAs: unknown; senderProfile: unknown; updateAction?: { label: string; path: string | null } | null; updateSecondAction?: { label: string; path: string | null } | null; update?: { kind: string; title: string; bookingId: string | null; registrationId: string | null; invite?: unknown; inviteKind?: string | null; change?: unknown; join?: unknown; cohostInvite?: MessageUpdate['cohostInvite']; lessonRequest?: MessageUpdate['lessonRequest']; detail?: string | null } | null; location?: CardLocation | null; contact?: CardContact | null; mentionSpans?: unknown; isAnnouncement?: true; quote?: MessageQuote | null; reactions?: MessageReaction[]; editedAt?: string | null; deleted?: boolean; can?: MessageCan | null; parentOf?: { playerId: string; name: string }[] | null; parentLine?: string | null; broadcast?: { id: string; deleted: boolean; current?: boolean | null } | null }

const ANSWER_LABELS = new Set(['Got it', 'Remind', 'Accept', 'Decline', 'OK', 'Can’t make it'])

function answerOpen(action: { label: string; path: string | null } | null | undefined): boolean {
  return action != null && action.path == null && ANSWER_LABELS.has(action.label)
}

export function isAnswerable(m: Pick<Item, 'updateAction' | 'updateSecondAction' | 'update'>): boolean {
  return m.update?.kind !== 'payment_received' && (answerOpen(m.updateAction) || answerOpen(m.updateSecondAction))
}

export const toItem = (m: Omit<Item, 'createdAt' | 'updateAction' | 'updateSecondAction' | 'editedAt'> & { createdAt: Date | string; editedAt?: string | Date | null; update?: { kind: string; title: string; bookingId: string | null; registrationId: string | null; invite?: unknown; inviteKind?: string | null; change?: unknown; join?: unknown; cohostInvite?: MessageUpdate['cohostInvite']; lessonRequest?: MessageUpdate['lessonRequest']; detail?: string | null; action: { label: string; path: string | null } | null; secondAction?: { label: string; path: string | null } | null } | null }): Item => ({
  id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach,
  senderShownAs: m.senderShownAs, senderProfile: m.senderProfile, updateAction: m.update?.action ?? null, updateSecondAction: m.update?.secondAction ?? null, update: m.update ? { kind: m.update.kind, title: m.update.title, bookingId: m.update.bookingId, registrationId: m.update.registrationId, invite: m.update.invite ?? null, inviteKind: m.update.inviteKind ?? null, change: m.update.change ?? null, join: m.update.join ?? null, cohostInvite: m.update.cohostInvite ?? null, lessonRequest: m.update.lessonRequest ?? null, detail: m.update.detail ?? null } : null, location: m.location ?? null, contact: m.contact ?? null, mentionSpans: m.mentionSpans, quote: m.quote ?? null, reactions: m.reactions ?? [], editedAt: m.editedAt ? new Date(m.editedAt).toISOString() : null, deleted: m.deleted ?? false, can: m.can ?? null, parentOf: m.parentOf ?? null, parentLine: parentOfLine((m.parentOf ?? []).map((p) => p.name), m.senderName), broadcast: m.broadcast ?? null, ...(m.isAnnouncement ? { isAnnouncement: true as const } : {}),
})
