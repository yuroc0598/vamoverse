import { randomUUID } from 'crypto'
import { notFound } from 'next/navigation'
import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { THREAD_COPY, THREAD_INFO_COPY as C } from '@/lib/format'
import { isGroupMode } from '@/lib/group-mode'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { runAs } from '@/server/commands/run'
import { PostingForm } from './posting-form'

export default async function PostingPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const { thread } = await orNotFound(run('messages.read', { threadId: id }))
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  if (!group || !actor.providerId || !thread.coach || !isGroupMode(thread.mode)) notFound()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  return (
    <EmeraldPage title={C.mode} size="default" titleSize="default" back={<EpBack href={`/messages/${thread.id}/settings`} prefetch={false} label={THREAD_COPY.settings} />}>
      <PostingForm key={`${thread.id}:${chatBoundary ?? ''}`} threadId={thread.id} mode={thread.mode} chatBoundary={chatBoundary} stamp={randomUUID()} />
    </EmeraldPage>
  )
}
