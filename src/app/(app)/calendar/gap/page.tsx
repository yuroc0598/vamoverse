import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarReturnHref, snapshotOf } from '@/lib/calendar-gap'
import { mustRethrow } from '@/lib/calendar-status'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { requireProviderPage } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { GapChoice } from './gap-choice'
import { GapHeader } from './gap-header'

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
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <GapHeader href={calendarReturnHref({ view: params.view, date: params.date }, nav.today)} />
      {snapshot ? <GapChoice key={boundary ?? ''} initial={snapshot} today={nav.today} chatBoundary={boundary} /> : <p role="alert" className="px-1 text-sm text-red-700">{COACH_CALENDAR_COPY.gapUnavailable}</p>}
    </div>
  )
}
