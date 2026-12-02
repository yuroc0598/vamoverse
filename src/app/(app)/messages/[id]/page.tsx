import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { InviteToButton } from '@/components/chat/invite-to'
import { buttonVariants } from '@/components/ui/button'
import { CHAT_LABELS, ME_TABS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { inviteTargets } from '@/server/chat-targets'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { Conversation } from './conversation'

export default async function ThreadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ draft?: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [{ id }, { draft }] = await Promise.all([params, searchParams])
  const { thread, messages } = await orNotFound(run('messages.read', { threadId: id }))
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const coachTools = thread.bookThemIn && actor.providerId
  const [book, targets] = coachTools
    ? await Promise.all([run('messages.bookDraft', { threadId: id }), inviteTargets(actor as ProviderActor)])
    : [null, []]
  const bookHref = book && book.players[0]
    ? `/offerings/new?${new URLSearchParams({ for: book.players[0].playerId, ...(book.date ? { date: book.date } : {}), ...(book.startTime ? { time: book.startTime } : {}) })}`
    : null
  const coachName = thread.replyPrivately ? messages.find((m) => m.fromCoach)?.senderName ?? thread.title : null
  return (
    <div className="mx-auto flex h-[calc(100dvh-13rem-env(safe-area-inset-bottom))] max-w-2xl flex-col md:h-[calc(100dvh-8rem)]">
      <BackLink href="/messages" label={ME_TABS_COPY.chat} />
      <div className="mb-3 mt-1 flex items-center gap-3">
        <Link href={`/messages/${thread.id}/info`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3" data-log="chat.info">
          <Avatar name={thread.title} size={40} />
          <span className="min-w-0">
            <span className="flex items-center gap-1 truncate text-lg font-semibold">{thread.title}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /></span>
            {(thread.subtitle || thread.username) && <span className="block truncate text-xs text-muted-foreground">{thread.subtitle ?? `@${thread.username}`}</span>}
          </span>
        </Link>
        {bookHref && <Link href={bookHref} className={cn(buttonVariants({ size: 'sm' }), 'flex')} data-log="chat.book">{CHAT_LABELS.bookThemIn}</Link>}
        {coachTools && <InviteToButton playerIds={thread.people.map((p) => p.playerId)} targets={targets} />}
      </div>
      <Conversation threadId={thread.id} group={group} initialDraft={draft?.slice(0, 2000) ?? ''}
        cantSend={thread.cantSend} replyPrivately={thread.replyPrivately && coachName ? { providerId: thread.replyPrivately.providerId, coach: coachName.split(' ')[0] } : null}
        initial={messages.map((m) => ({ id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach }))} />
    </div>
  )
}
