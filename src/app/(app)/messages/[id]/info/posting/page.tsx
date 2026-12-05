import { notFound } from 'next/navigation'
import { BackLink } from '@/components/back-to-me'
import { THREAD_COPY, THREAD_INFO_COPY as C } from '@/lib/format'
import { isGroupMode } from '@/lib/group-mode'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PostingForm } from './posting-form'

export default async function PostingPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const { thread } = await orNotFound(run('messages.read', { threadId: id }))
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  if (!group || !actor.providerId || !thread.coach || !isGroupMode(thread.mode)) notFound()
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={`/messages/${thread.id}/settings`} label={THREAD_COPY.settings} />
      <h1 className="px-1 text-3xl font-bold">{C.mode}</h1>
      <PostingForm threadId={thread.id} mode={thread.mode} />
    </div>
  )
}
