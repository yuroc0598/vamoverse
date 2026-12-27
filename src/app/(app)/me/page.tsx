import { ChartColumn, CircleCheck, GraduationCap, History, Plus, Settings, UsersRound, Wallet } from 'lucide-react'
import { ME_COPY, ME_PROFILE_COPY as C, ME_TABS_COPY, MESSAGE_COPY, ratingValueText } from '@/lib/format'
import { startCoachingEligible } from '@/lib/my-page'
import { formatDateTime } from '@/lib/time'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { WhistleIcon } from '@/components/whistle-icon'
import { backTo, safeFrom } from '@/lib/back'
import { requireOnboarded } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getAccount, getCoachSettings, getMePage, getProfileVisibility, listBookings, listClients, listMyCoaches, listPlayers } from '@/api/sdk.gen'
import { MeHeader, MeSheet, tileFact, type MeRow, type MeTile } from './me-header'

const DEAD = new Set(['cancelled', 'late_cancelled', 'declined', 'expired'])

function nextLabel(when: number, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(new Date(when))
  const time = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(when)).replace(':00 ', ' ')
  return `${day} ${time}`
}

function joinNames(names: string[]): string {
  if (names.length < 3) return names.join(MESSAGE_COPY.listAnd)
  return `${names.slice(0, -1).join(', ')}${MESSAGE_COPY.listAnd}${names[names.length - 1]}`
}

export default async function MePage({ searchParams }: { searchParams?: Promise<{ from?: string }> } = {}) {
  const actor = await requireOnboarded()
  const from = (await searchParams)?.from
  const back = safeFrom(from) ? backTo(from, { href: '/messages', label: ME_TABS_COPY.chat }) : null
  const [page, account, listed, coaches, upcoming, past, timeZone, visibility] = await Promise.all([
    ask(getMePage),
    ask(getAccount),
    ask(listPlayers, {}),
    ask(listMyCoaches).then((answer) => answer.items),
    everything(listBookings, { query: { scope: 'upcoming' } }),
    everything(listBookings, { query: { scope: 'past' } }),
    viewerTimeZone(),
    ask(getProfileVisibility, {}),
  ])
  const vs: Record<string, boolean> = {}
  for (const s of visibility.switches) vs[s.key] = s.visible
  const rowsOf = (key: string) => page.groups.find((g) => g.key === key)?.rows ?? []
  const money = rowsOf('money')[0]
  const coaching = rowsOf('coaching')
  const sessionsPath = coaching.find((r) => r.key === 'sessions')?.path ?? '/sessions'
  const startPath = coaching.find((r) => r.key === 'start')?.path
  const me = listed.items.find((p) => p.id === actor.playerId)
  const kids = listed.items.filter((p) => p.id !== actor.playerId).sort((a, b) => (a.birthYear ?? 9999) - (b.birthYear ?? 9999) || String(a.birthDate ?? '').localeCompare(String(b.birthDate ?? '')))
  const rating = me?.utrSingles != null ? `UTR ${me.utrSingles}` : me?.ntrp != null ? `NTRP ${ratingValueText('ntrp', me.ntrp)}` : me?.wtn != null ? `WTN ${me.wtn}` : null
  const settings = actor.providerId ? await ask(getCoachSettings) : null
  const roles = settings
    ? [settings.offersCoaching ? 'Coach' : null, settings.offersHitting ? 'Paid hitter' : null]
    : [rating || kids.length === 0 ? 'Player' : null]
  const labels = [...roles, vs.rating === false ? null : rating, vs.city === false ? null : account.city].filter((label): label is string => Boolean(label))

  const NEXT = C.next.replace(' {when}', '')
  const LAST = C.last.replace(' {date}', '')
  const liveUpcoming = upcoming.filter((b) => !DEAD.has(b.status))
  const nextUp = liveUpcoming.map((b) => +new Date(b.session.startsAt)).filter((at) => Number.isFinite(at)).sort((a, b) => a - b)[0]
  const coachFact = coaches.length === 0 ? C.findCoach : nextUp !== undefined ? tileFact(coaches.length, NEXT, nextLabel(nextUp, timeZone)) : String(coaches.length)
  const tiles: MeTile[] = [{ key: 'coaches', href: '/coaches', icon: WhistleIcon, title: C.coaches, fact: coachFact, log: 'me.coaches' }]
  if (settings) {
    const clients = await everything(listClients, { query: { booked: true, includeArchived: true } })
    const nextAt = clients.filter((c) => c.status !== 'archived' && c.nextSessionAt).map((c) => +new Date(c.nextSessionAt!)).sort((a, b) => a - b)[0]
    const teaching = settings.offersCoaching
    const fact = clients.length === 0 ? (teaching ? C.noStudentsYet : C.noPlayersYet) : nextAt !== undefined ? tileFact(clients.length, NEXT, nextLabel(nextAt, timeZone)) : String(clients.length)
    tiles.push({ key: 'roster', href: '/students', icon: teaching ? GraduationCap : UsersRound, title: teaching ? C.students : C.players, fact, log: 'me.students' })
  } else {
    const taken = past.filter((b) => !DEAD.has(b.status))
    const lastAt = taken.map((b) => +new Date(b.session.startsAt)).filter((at) => Number.isFinite(at)).sort((a, b) => b - a)[0]
    const kidNames = kids.map((k) => k.displayName.trim().split(/\s+/)[0] || k.displayName)
    const fact = kidNames.length > 0 ? joinNames(kidNames) : taken.length === 0 ? C.noLessonsYet : tileFact(taken.length, LAST, formatDateTime(new Date(lastAt), timeZone, { weekday: undefined, hour: undefined, minute: undefined }))
    tiles.push({ key: 'progress', href: kidNames.length > 0 || taken.length > 0 ? '/progress' : '/sessions', icon: ChartColumn, title: C.progress, fact, log: 'me.progress' })
  }

  const moneyValue = money?.detail && money.detail !== ME_COPY.nothingToPay ? money.detail : null
  const first: MeRow[] = [
    { href: sessionsPath, icon: History, title: C.pastSessions, log: 'me.pastSessions' },
    { href: money?.path ?? '/money', icon: Wallet, title: ME_COPY.money, value: moneyValue, log: 'me.money' },
  ]
  if (startCoachingEligible(actor) && startPath) first.push({ href: startPath, icon: Plus, title: ME_COPY.startCoaching, log: 'me.startCoaching' })
  if (page.setup) first.unshift({ href: `/onboarding?step=${page.setup.step}`, icon: CircleCheck, title: ME_COPY.continueSetup, log: 'me.continueSetup' })
  const cards: MeRow[][] = [first]
  cards.push([{ href: '/settings', icon: Settings, title: ME_COPY.settings, log: 'me.settings' }])

  return (
    <div data-ep-page className="flex min-h-[100dvh] flex-col bg-[#F5F6F6] max-md:pb-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] md:min-h-screen">
      <MeHeader name={account.displayName || actor.displayName} username={account.username} photoUrl={account.photoUrl} intro={vs.aboutMe === false ? null : account.aboutMe} addIntroHref={account.aboutMe ? null : '/settings/profile/about?from=me'} labels={labels} tiles={tiles} counts={page.follow ?? null} back={back} />
      <MeSheet cards={cards} />
    </div>
  )
}
