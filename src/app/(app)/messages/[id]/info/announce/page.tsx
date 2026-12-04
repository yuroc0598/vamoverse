import { BackLink } from '@/components/back-to-me'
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
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={`/messages/${id}/info`} label={details.title} />
      <h1 className="px-1 text-3xl font-bold">{G.announce}</h1>
      <AnnounceForm threadId={id} chatBoundary={chatBoundary} />
    </div>
  )
}
