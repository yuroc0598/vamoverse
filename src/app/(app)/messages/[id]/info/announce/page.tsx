import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { GROUP_DETAILS_COPY as G } from '@/lib/format'
import { notFound } from 'next/navigation'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { requireOnboarded } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { AnnounceForm } from './announce-form'

export default async function AnnouncePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const { id } = await params
  const details = await runAs(actor)('messages.groupDetails', { threadId: id }).catch(() => null)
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
