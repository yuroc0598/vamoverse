import { NewFormHead } from '@/components/new-form-head'
import { OfferingForm } from '@/components/offering-form'
import { backTo } from '@/lib/back'
import { studentOptions } from '@/lib/student-label'
import { ME_TABS_COPY, NEW_OFFERING_COPY, OFFERING_KINDS, type OfferingKind } from '@/lib/format'
import { todayIn, zonedToUtc } from '@/lib/time'
import { requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachSettings, listClients, listCourts, getCoachDays, getCoachLessonRequest } from '@/api/sdk.gen'
import { lessonOf } from '@/lib/lesson-card'
import type { LessonRequestPrefill } from '@/components/offering-form'

const startFor = (addStart: { date: string; time: string } | null, time: string | undefined, timeZone: string, fallback: { date: string; time: string }) => {
  if (!addStart) return fallback
  const wanted = time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null
  return { date: addStart.date, time: wanted && zonedToUtc(addStart.date, wanted, timeZone).getTime() > Date.now() ? wanted : addStart.time }
}

export function lessonPrefillOf(raw: unknown): { prefill: LessonRequestPrefill; lengthMinutes: number; priceCents: number | null } | null {
  const card = lessonOf(raw)
  if (!card || (card.state !== 'open' && card.state !== 'waitlisted')) return null
  return {
    prefill: {
      requestId: card.requestId,
      playerId: card.player.playerId,
      playerName: card.player.name,
      viewerName: card.askedBy.name || card.player.name,
      forChild: card.player.forChild,
    },
    lengthMinutes: card.lengthMinutes,
    priceCents: card.priceCents,
  }
}

export default async function NewOfferingPage({ searchParams }: { searchParams: Promise<{ kind?: string; date?: string; time?: string; for?: string; from?: string; request?: string }> }) {
  await requireProviderPage()
  const query = await searchParams
  const kind = query.kind
  const requestId = typeof query.request === 'string' && query.request ? query.request : null
  const lesson = requestId ? await ask(getCoachLessonRequest, { path: { requestId } }).catch(() => null) : null
  const found = lessonPrefillOf(lesson)
  const back = backTo(typeof query.from === 'string' ? query.from : undefined, { href: '/calendar', label: ME_TABS_COPY.calendar })
  const [settings, courtList, clients] = await Promise.all([ask(getCoachSettings), ask(listCourts), everything(listClients, {})])
  const courts = courtList.items
  const menuKind = kind === 'private' || kind === 'group' || kind === 'hitting' ? kind : null
  const menuLocked = menuKind != null
  const menuTitle = menuKind === 'private' ? NEW_OFFERING_COPY.newPrivate : menuKind === 'group' ? NEW_OFFERING_COPY.newGroup : NEW_OFFERING_COPY.newHitting
  const day = query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? await ask(getCoachDays, { query: { from: query.date, to: query.date } }).catch(() => null) : null
  const dayStart = day?.days[0]?.addStart ?? null
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <NewFormHead backHref={back.href} backLabel={back.label} title={menuLocked ? menuTitle : kind === 'hitting' ? NEW_OFFERING_COPY.hitting : NEW_OFFERING_COPY.lesson} />
      {requestId && !found && <p role="status" className="mb-3 text-[14px] text-muted-foreground">{NEW_OFFERING_COPY.requestGone}</p>}
      <OfferingForm settings={settings} courts={courts} today={todayIn(settings.timezone)} start={startFor(dayStart, query.time, settings.timezone, settings.defaultStart)} students={studentOptions(clients)} initialPlayerId={query.for} initialKind={kind && (OFFERING_KINDS as readonly string[]).includes(kind) ? kind as OfferingKind : undefined} initialDurationMinutes={found?.lengthMinutes ?? (menuKind === 'hitting' ? 90 : undefined)} initialPriceCents={found?.priceCents ?? (menuKind === 'hitting' ? (settings.rateHittingCents ?? 6000) : undefined)} lessonRequest={found?.prefill ?? null} />
    </div>
  )
}
