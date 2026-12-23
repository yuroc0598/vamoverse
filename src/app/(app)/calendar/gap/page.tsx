import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { calendarReturnHref, snapshotOf } from '@/lib/calendar-gap'
import { mustRethrow } from '@/lib/calendar-status'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireProviderPage } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getCoachNav, listAvailability } from '@/api/sdk.gen'
import { GapChoice } from './gap-choice'
import { GapHeader } from './gap-header'

type Params = { view?: string | string[]; date?: string | string[] }

export default async function CalendarGapPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireProviderPage()
  const [nav, params, auth] = await Promise.all([ask(getCoachNav), searchParams, resolveAuth()])
  const read = await ask(listAvailability, { query: { from: nav.today, to: nav.today } }).catch((error: unknown) => {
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
