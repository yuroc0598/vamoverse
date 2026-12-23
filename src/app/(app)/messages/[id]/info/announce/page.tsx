import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { GROUP_DETAILS_COPY as G } from '@/lib/format'
import { notFound } from 'next/navigation'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireOnboarded } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { getThreadDetails } from '@/api/sdk.gen'
import { AnnounceForm } from './announce-form'

export default async function AnnouncePage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const session = { 'X-Page-Session': chatBoundary }
  const { id } = await params
  const details = await ask(getThreadDetails, { path: { threadId: id }, headers: session }).catch(() => null)
  if (!details || !details.can.announce) notFound()
  return (
    <EmeraldPage
      title={G.announce}
      size="default"
      titleSize="default"
      back={<EpBack href={`/messages/${id}/info`} label={`Back to ${details.title} details`} />}
    >
      <AnnounceForm threadId={id} chatBoundary={chatBoundary} />
    </EmeraldPage>
  )
}
