import { reasonOf } from '@/lib/auth-flow'

export type InviteKind = 'lesson' | 'group' | 'hitting' | 'camp' | 'tournament'
export type InviteState = 'waiting' | 'accepted' | 'declined' | 'expired' | 'cancelled' | 'blocked' | 'event_cancelled'

export interface InvitePlayer {
  playerId: string
  name: string | null
}

export interface InviteDay {
  date: string
  label: string
}

export interface InviteCard {
  inviteId: string
  kind: InviteKind
  title: string
  startsAt: string
  endsAt: string
  timezone: string
  place: string
  priceCents: number
  invitedBy: string
  forPlayer: InvitePlayer | null
  answerBy: string
  state: InviteState
  endReason?: 'unavailable' | null
  allowed: string[]
  days?: InviteDay[] | null
}

export type InviteButtonKey = 'accept' | 'decline' | 'cancel' | 'viewInvite'

export function isInviteCard(value: unknown): value is InviteCard {
  if (typeof value !== 'object' || value === null) return false
  const card = value as Record<string, unknown>
  return typeof card.inviteId === 'string' && typeof card.state === 'string'
}

export function inviteOf(value: unknown): InviteCard | null {
  if (typeof value !== 'object' || value === null) return null
  const holder = value as Record<string, unknown>
  if (isInviteCard(holder.invite)) return holder.invite
  return null
}

export interface InviteViewer {
  isCoach: boolean
}

export interface InviteDeps {
  accept: () => Promise<{ checkoutUrl: string | null }>
  decline: () => Promise<unknown>
  cancel: () => Promise<unknown>
  push: (path: string) => void
}

export type InviteResult =
  | { status: 'accepted'; checkout: string | null }
  | { status: 'posted' }
  | { status: 'navigated' }
  | { status: 'omitted' }

export async function performInviteButton(
  key: InviteButtonKey,
  viewInvitePath: string | null,
  deps: InviteDeps,
  payPath: string | null = null,
  priceCents = 0,
): Promise<InviteResult> {
  switch (key) {
    case 'accept': {
      if (payPath && priceCents > 0) {
        deps.push(payPath)
        return { status: 'navigated' }
      }
      try {
        const answer = await deps.accept()
        const checkout = typeof answer === 'object' && answer !== null && 'checkoutUrl' in answer
          ? (answer as { checkoutUrl: unknown }).checkoutUrl
          : null
        return { status: 'accepted', checkout: typeof checkout === 'string' ? checkout : null }
      } catch (error) {
        if (payPath && reasonOf(error) === 'method_required') {
          deps.push(payPath)
          return { status: 'navigated' }
        }
        throw error
      }
    }
    case 'decline':
      await deps.decline()
      return { status: 'posted' }
    case 'cancel':
      await deps.cancel()
      return { status: 'posted' }
    case 'viewInvite':
      if (!viewInvitePath) return { status: 'omitted' }
      deps.push(viewInvitePath)
      return { status: 'navigated' }
  }
}

export function inviteFirstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

export function invitePayPath(kind: InviteKind, inviteId: string, viewInvitePath: string | null): string {
  if ((kind === 'camp' || kind === 'tournament') && viewInvitePath) return viewInvitePath
  return `/b/${inviteId}`
}
