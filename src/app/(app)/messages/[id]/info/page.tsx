import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { BackLink } from '@/components/back-to-me'
import { THREAD_INFO_COPY as C } from '@/lib/format'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { orNotFound, requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ThreadSettings } from './thread-settings'

export default async function ThreadInfoPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const { id } = await params
  const [{ thread }, info] = await Promise.all([orNotFound(run('messages.read', { threadId: id })), run('messages.members', { threadId: id })])
  const group = thread.kind !== 'direct' && thread.kind !== 'pair'
  const coach = Boolean(actor.providerId) && thread.coach
  const back = encodeURIComponent(`/messages/${thread.id}/info`)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={`/messages/${thread.id}`} label={thread.title} />
      <div className="flex items-center gap-3 px-1">
        <Avatar name={thread.title} size={56} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold">{thread.title}</h1>
          {thread.subtitle && <p className="text-sm text-muted-foreground">{thread.subtitle}</p>}
        </div>
      </div>
      <section aria-label={C.members.replace('{n}', String(info.members.length))}>
        <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.members.replace('{n}', String(info.members.length))}</h2>
        <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
          {info.members.map((m) => {
            const self = coach && m.players?.length === 1 && m.players[0].name === m.label ? m.players[0] : null
            const kids = coach && !self ? m.players ?? [] : []
            const head = (
              <>
                <Avatar name={m.label} photoUrl={m.photoUrl} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{m.label}{m.me ? ` · ${C.you}` : m.coach ? ` · ${C.coach}` : ''}</span>
                  {m.username && <span className="block truncate text-xs text-muted-foreground">@{m.username}</span>}
                </span>
              </>
            )
            const text = (
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium">{m.label}{m.me ? ` · ${C.you}` : m.coach ? ` · ${C.coach}` : ''}</span>
                {m.username && <span className="block break-words text-xs text-muted-foreground">@{m.username}</span>}
              </span>
            )
            const tap = resolveTap({ shownAs: m.shownAs, profile: m.profile, mine: m.me, name: m.label, from: `/messages/${thread.id}/info` })
            return (
              <li key={`${m.label}:${m.username ?? ''}`} className="px-4 py-2">
                {group ? (
                  <div className="flex min-h-11 items-center gap-2">
                    <AvatarTap action={tap} name={m.label} photoUrl={tapPhoto(m.shownAs, m.photoUrl)} size={40} />
                    {self
                      ? <Link href={`/people/${self.playerId}?from=${back}`} className="flex min-h-11 min-w-0 flex-1 items-center gap-3" data-log="chatInfo.person">{text}<ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /></Link>
                      : <div className="flex min-h-11 min-w-0 flex-1 items-center">{text}</div>}
                  </div>
                ) : self
                  ? <Link href={`/people/${self.playerId}?from=${back}`} className="flex min-h-11 items-center gap-3" data-log="chatInfo.person">{head}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden /></Link>
                  : <div className="flex min-h-11 items-center gap-3">{head}</div>}
                {kids.length > 0 && (
                  <ul className="mt-1 space-y-1 pl-12">
                    {kids.map((p) => (
                      <li key={p.playerId}>
                        <Link href={`/people/${p.playerId}?from=${back}`} className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-sm hover:bg-gray-50" data-log="chatInfo.person">
                          {p.name}<ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      <ThreadSettings threadId={thread.id} name={thread.title} group={group} coach={coach} muted={info.muted} showName={info.showName} mode={thread.mode}
        canLeave={info.canLeave} leaveReason={info.leaveReason} canBlock={thread.canBlock} iBlocked={thread.iBlocked} />
    </div>
  )
}
