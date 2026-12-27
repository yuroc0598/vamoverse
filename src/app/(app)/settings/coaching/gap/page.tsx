import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'
import { snapshotOf } from '@/lib/calendar-gap'
import { mustRethrow } from '@/lib/calendar-status'
import { ME_COPY, SETTINGS_LIST_COPY as T } from '@/lib/format'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireProviderPage } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getCoachNav, getCoachSettings, listAvailability } from '@/api/sdk.gen'
import { GapWheels } from './gap-wheels'

export default async function CoachingGapPage() {
  await requireProviderPage()
  const [nav, auth, settings] = await Promise.all([ask(getCoachNav), resolveAuth(), ask(getCoachSettings).catch(() => null)])
  const read = await ask(listAvailability, { query: { from: nav.today, to: nav.today } }).catch((error: unknown) => {
    if (mustRethrow(error)) throw error
    return null
  })
  const snapshot = read ? snapshotOf(read) : null
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = settings?.offersCoaching === false
  return (
    <EmeraldPage title={session ? T.timeBetweenSessions : ME_COPY.coachGap} tone="bar" back={<EpBarBack href="/settings" label={ME_COPY.settings} />}>
      <div className="mx-auto max-w-md space-y-3 md:space-y-5">
        {snapshot ? <GapWheels key={boundary ?? ''} initial={snapshot} today={nav.today} chatBoundary={boundary} session={session} /> : <p role="alert" className="px-1 text-sm text-red-700">{COACH_CALENDAR_COPY.gapUnavailable}</p>}
      </div>
    </EmeraldPage>
  )
}
