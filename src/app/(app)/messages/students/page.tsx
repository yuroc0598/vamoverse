import { notFound } from 'next/navigation'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { AllStudentsView } from '@/components/chat/all-students-view'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { requireOnboarded } from '@/web/guards'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getPerson } from '@/api/sdk.gen'
import { getBroadcastAudience, listBroadcasts } from '@/lib/chat-actions'

export const dynamic = 'force-dynamic'

export default async function AllStudentsPage() {
  const actor = await requireOnboarded()
  if (!actor.providerId) notFound()
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': boundary }
  const [audience, broadcasts, person, timeZone] = await Promise.all([
    ask(getBroadcastAudience, { headers: session }).catch(() => null),
    ask(listBroadcasts, { query: { limit: 50 }, headers: session }).catch(() => null),
    ask(getPerson, { path: { userId: actor.userId } }).catch(() => null),
    viewerTimeZone(),
  ])
  const players = person?.role === 'hitter'
  if (audience && audience.total === 0) notFound()
  const title = players ? 'All players' : 'All students'
  return (
    <EmeraldPage title={title} size="default" titleSize="default"
      back={<EpBack href="/messages" label="Messages" />}>
      <AllStudentsView
        audience={audience?.recipients ?? []}
        initialItems={broadcasts?.items ?? []}
        players={players}
        chatBoundary={boundary}
        zone={timeZone}
      />
    </EmeraldPage>
  )
}
