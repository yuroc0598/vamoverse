import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { BackLink } from '@/components/back-to-me'
import { InviteToButton } from '@/components/chat/invite-to'
import { ListSection } from '@/components/me-list'
import { buttonVariants } from '@/components/ui/button'
import { backTo, withFrom } from '@/lib/back'
import { ME_LISTS_COPY, PERSON_COPY as C, STUDENT_LABELS, THREAD_INFO_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { inviteTargets } from '@/web/links'
import { ask } from '@/web/ask'
import { getCoachPlayer, getCoachSettings } from '@/api/sdk.gen'
import { MessageButton } from './message-button'
import { NotesForm } from './notes-form'

export default async function PersonPage({ params, searchParams }: { params: Promise<{ playerId: string }>; searchParams: Promise<{ from?: string }> }) {
  await requireProviderPage()
  const [{ playerId }, { from }] = await Promise.all([params, searchParams])
  const [p, targets, settings] = await Promise.all([orNotFound(ask(getCoachPlayer, { path: { playerId } })), inviteTargets([playerId]), ask(getCoachSettings)])
  const rosterLabel = settings.offersCoaching ? ME_LISTS_COPY.students : ME_LISTS_COPY.players
  const back = backTo(from, { href: '/students', label: rosterLabel }, { '/students': rosterLabel })
  const here = `/people/${playerId}${from ? `?from=${encodeURIComponent(from)}` : ''}`
  const detail = [p.junior && p.age !== null ? String(p.age) : null, p.rating, p.junior ? C.parent.replace('{name}', p.contactName) : `@${p.contactUsername}`].filter(Boolean).join(' · ')
  const siblings = p.family.filter((f) => f.playerId !== p.playerId)
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href={back.href} label={back.label} />
      <div className="flex items-center gap-4 px-1">
        <Avatar name={p.playerName} photoUrl={p.photoUrl} size={64} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold">{p.playerName}</h1>
          {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
        </div>
      </div>
      {!p.removed && (
        <div className="flex flex-wrap gap-2">
          <MessageButton playerId={p.threadTarget.playerId} />
          {p.bookFor && <Link href={withFrom(`/offerings/new?for=${p.bookFor.playerId}`, here)} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'flex')} data-log="person.book">{STUDENT_LABELS.bookFor}</Link>}
          <InviteToButton playerIds={[p.playerId]} targets={targets} label="Invite to a lesson" />
        </div>
      )}
      <p className="px-1 text-sm"><span className="text-muted-foreground">{C.paid}: </span><span className={p.paid.notPaidCents > 0 ? 'font-medium text-red-700' : ''}>{p.paid.text}</span></p>
      {siblings.length > 0 && (
        <ListSection title={THREAD_INFO_COPY.family}>
          {siblings.map((f) => (
            <li key={f.playerId}>
              <Link href={withFrom(`/people/${f.playerId}`, here)} className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-gray-50">
                <Avatar name={f.name} photoUrl={f.photoUrl} size={36} />
                <span className="min-w-0 flex-1 text-sm font-medium">{f.name}{f.age !== null ? <span className="font-normal text-muted-foreground"> · {f.age}</span> : null}</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ListSection>
      )}
      <ListSection title={p.comingUp.title}>
        {p.comingUp.rows.length ? p.comingUp.rows.map((r, i) => (
          <li key={`${r.sessionId ?? r.eventId}:${i}`}>
            <Link href={withFrom(r.sessionId ? `/sessions/${r.sessionId}` : `/events/${r.eventId}`, here)} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-gray-50">
              <span className="min-w-0"><span className="block text-sm font-medium">{r.title}</span><span className="block text-xs text-muted-foreground">{[r.whenText, r.statusText].filter(Boolean).join(' · ')}</span></span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        )) : <li className="px-4 py-3 text-sm text-muted-foreground">{C.nothingComingUp}</li>}
      </ListSection>
      <ListSection title={p.history.title}>
        {p.history.rows.length ? p.history.rows.map((r) => (
          <li key={r.sessionId} className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="min-w-0"><span className="block text-sm font-medium">{r.title}</span><span className="block text-xs text-muted-foreground">{r.whenText}</span></span>
            <span className={cn('shrink-0 text-xs', r.came ? 'text-muted-foreground' : 'text-red-700')}>{r.text}</span>
          </li>
        )) : <li className="px-4 py-3 text-sm text-muted-foreground">{C.noHistory}</li>}
      </ListSection>
      <div className="rounded-2xl border bg-white p-4">
        <NotesForm playerId={p.playerId} notes={p.notes ?? ''} />
      </div>
    </div>
  )
}
