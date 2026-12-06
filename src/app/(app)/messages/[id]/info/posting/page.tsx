import { randomUUID } from 'crypto'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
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
    <div className="mx-auto max-w-2xl space-y-5 max-md:space-y-3">
      <div className="max-md:-mx-4 max-md:flex max-md:min-h-11 max-md:items-center max-md:gap-1.5 max-md:border-b max-md:border-[#e3e3e6] max-md:px-4 md:contents md:space-y-5">
        <Link href={`/messages/${thread.id}/settings`} prefetch={false} className="flex h-11 w-11 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700 md:-my-2 md:-ml-1 md:h-auto md:min-h-11 md:w-fit md:justify-start md:gap-0.5 md:pr-3 md:text-sm md:font-medium md:hover:underline">
          <ChevronLeft className="h-6 w-6 md:h-4 md:w-4" aria-hidden />
          <span className="sr-only md:not-sr-only">{THREAD_COPY.settings}</span>
        </Link>
        <h1 className="min-w-0 font-bold max-md:break-words max-md:text-[17px] max-md:leading-tight md:px-1 md:text-3xl">{C.mode}</h1>
      </div>
      <PostingForm key={`${thread.id}:${chatBoundary ?? ''}`} threadId={thread.id} mode={thread.mode} chatBoundary={chatBoundary} stamp={randomUUID()} />
    </div>
  )
}
