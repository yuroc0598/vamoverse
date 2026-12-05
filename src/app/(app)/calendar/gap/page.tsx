import { BackLink } from '@/components/back-to-me'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarReturnHref, snapshotOf } from '@/lib/calendar-gap'
import { mustRethrow } from '@/lib/calendar-status'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { requireProviderPage } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { GapChoice } from './gap-choice'

type Params = { view?: string | string[]; date?: string | string[] }

export default async function CalendarGapPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, params, auth] = await Promise.all([run('coach.nav', {}), searchParams, resolveAuth()])
  const read = await run('availability.days', { from: nav.today, to: nav.today }).catch((error: unknown) => {
    if (mustRethrow(error)) throw error
    return null
  })
  const snapshot = read ? snapshotOf(read) : null
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  return (
    <div className="mx-auto max-w-md space-y-5">
      <BackLink href={calendarReturnHref({ view: params.view, date: params.date }, nav.today)} label={COACH_CALENDAR_COPY.gapBack} />
      <h1 className="px-1 text-2xl font-bold">{COACH_CALENDAR_COPY.gap}</h1>
      {snapshot ? <GapChoice key={boundary ?? ''} initial={snapshot} today={nav.today} chatBoundary={boundary} /> : <p role="alert" className="px-1 text-sm text-red-700">{COACH_CALENDAR_COPY.gapUnavailable}</p>}
    </div>
  )
}
