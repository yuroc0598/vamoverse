import { ask } from '@/web/ask'
import { getLessonAvailability, getLessonRequest, listOpenTimes, listPlayers } from '@/api/sdk.gen'
import type { LessonCard as LessonCardAnswer } from '@/api/types.gen'
import type { LessonCard } from '@/lib/waitlist-types'
import type { LessonRequestPanelProps, LessonRequestPlayer } from '@/components/request-lesson'
import type { OpenTimesSectionProps } from '@/components/open-times'
import { hasAnySlots, matchPick, resolveOpenRole, OPEN_TIMES_COPY } from '@/lib/open-times'
import { firstNameOf } from '@/lib/format'

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

function cardOf(answer: LessonCardAnswer): LessonCard {
  const coach = answer.coach as { providerId?: unknown; name?: unknown }
  const askedBy = answer.askedBy as { userId?: unknown; name?: unknown }
  const player = answer.player as { playerId?: unknown; name?: unknown; level?: unknown; photoUrl?: unknown; forChild?: unknown }
  return {
    requestId: answer.requestId,
    version: answer.version,
    requestedAt: answer.requestedAt,
    state: answer.state,
    endReason: answer.endReason,
    answeredBy: answer.answeredBy,
    answeredRef: answer.answeredRef,
    coach: { providerId: textOf(coach.providerId), name: textOf(coach.name) },
    askedBy: { userId: textOf(askedBy.userId), name: textOf(askedBy.name) },
    player: {
      playerId: textOf(player.playerId),
      name: textOf(player.name),
      level: textOf(player.level),
      photoUrl: typeof player.photoUrl === 'string' ? player.photoUrl : null,
      forChild: typeof player.forChild === 'string' ? player.forChild : null,
    },
    kind: answer.kind,
    lengthMinutes: answer.lengthMinutes,
    priceCents: answer.priceCents,
    position: answer.position,
    waitingCount: answer.waitingCount,
    invite: answer.invite ? { bookingId: answer.invite.bookingId, startsAt: answer.invite.startsAt, endsAt: answer.invite.endsAt, place: answer.invite.place ?? '', timezone: (answer.invite as { timezone?: string }).timezone ?? null } : null,
    answeredBooking: answer.answeredBooking ? { ...answer.answeredBooking, timezone: (answer.answeredBooking as { timezone?: string }).timezone ?? null } : null,
    allowed: answer.allowed.filter((a): a is LessonCard['allowed'][number] => a === 'pick_time' || a === 'add_to_waitlist' || a === 'decline' || a === 'remove' || a === 'take_back'),
  }
}

function levelLineOf(card: LessonCard | null): string | null {
  if (!card || !card.player.name) return null
  return card.player.level ? `${card.player.name} · ${card.player.level}` : card.player.name
}

export async function openTimesSectionProps(
  slug: string,
  options: { signedIn: boolean; signInHref: string; offersCoaching: boolean; offersHitting: boolean; date?: string | null; slot?: string | null; startsAt?: string | null; forPlayerId?: string | null },
): Promise<OpenTimesSectionProps> {
  const { signedIn, signInHref, offersCoaching, offersHitting, date, slot, startsAt, forPlayerId } = options
  const role = resolveOpenRole(offersCoaching, offersHitting)
  const query = { role: role ?? undefined, days: 42 } as { role?: 'private' | 'hitting'; days: number; forPlayerId?: string }
  const open = signedIn && forPlayerId
    ? await ask(listOpenTimes, { path: { slug }, query: { ...query, forPlayerId } }).catch(() => ask(listOpenTimes, { path: { slug }, query }))
    : await ask(listOpenTimes, { path: { slug }, query })
  const pick = matchPick(open, { date, slot, startsAt })
  const coachFirst = firstNameOf(open.provider.name)
  const base = { open, slug, role, signedIn, signInHref, forPlayerId: signedIn ? forPlayerId ?? null : null, initialSelected: pick.selected, initialPicked: pick.picked, initialNotice: pick.linkMissed ? OPEN_TIMES_COPY.linkTaken.replace('{coach}', coachFirst) : null }
  if (hasAnySlots(open)) return { ...base, lessonRequest: null }
  const emptyRequest: LessonRequestPanelProps = {
    coachProviderId: '', coachFirst, hittingProvider: role === 'hitting', signedIn, signInHref, version: '', timeZone: open.timezone, players: [],
  }
  if (!signedIn) return { ...base, lessonRequest: emptyRequest }
  const availability = await ask(getLessonAvailability, { query: { slug } }).catch(() => null)
  if (!availability) return { ...base, lessonRequest: emptyRequest }
  const family = await ask(listPlayers, {}).then((f) => f.items, () => [])
  const born = new Map(family.map((p) => [p.id, p.birthDate ?? '9999']))
  const photos = new Map(family.map((p) => [p.id, p.photoUrl ?? null]))
  const ordered = [...availability.players].sort((a, b) => Number(b.junior) - Number(a.junior) || (born.get(a.playerId) ?? '9999').localeCompare(born.get(b.playerId) ?? '9999'))
  const players: LessonRequestPlayer[] = await Promise.all(
    ordered.map(async (player) => {
      const answer = player.requestId ? await ask(getLessonRequest, { path: { requestId: player.requestId } }).catch(() => null) : null
      const card = answer ? cardOf(answer) : null
      return { player: { ...player, photoUrl: photos.get(player.playerId) ?? null }, junior: player.junior, levelLine: levelLineOf(card), card }
    }),
  )
  const lessonRequest: LessonRequestPanelProps = {
    coachProviderId: availability.coachProviderId,
    coachFirst,
    hittingProvider: role === 'hitting',
    signedIn,
    signInHref,
    version: availability.version,
    timeZone: open.timezone,
    players,
  }
  return { ...base, lessonRequest }
}
