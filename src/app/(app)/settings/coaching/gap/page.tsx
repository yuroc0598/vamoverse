import { BackLink } from '@/components/back-to-me'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { snapshotOf } from '@/lib/calendar-gap'
import { mustRethrow } from '@/lib/calendar-status'
import { ME_COPY } from '@/lib/format'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { requireProviderPage } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { GapChoice } from '../../../calendar/gap/gap-choice'

export default async function CoachingGapPage() {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, auth] = await Promise.all([run('coach.nav', {}), resolveAuth()])
  const read = await run('availability.days', { from: nav.today, to: nav.today }).catch((error: unknown) => {
    if (mustRethrow(error)) throw error
    return null
  })
  const snapshot = read ? snapshotOf(read) : null
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  return (
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <BackLink href="/settings" label={ME_COPY.settings} />
      <h1 className="px-1 text-2xl font-bold">{ME_COPY.coachGap}</h1>
      <p className="px-1 text-sm text-muted-foreground">Time you keep free between back-to-back lessons.</p>
      {snapshot ? <GapChoice key={boundary ?? ''} initial={snapshot} today={nav.today} chatBoundary={boundary} /> : <p role="alert" className="px-1 text-sm text-red-700">{COACH_CALENDAR_COPY.gapUnavailable}</p>}
    </div>
  )
}
