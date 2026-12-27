import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { CLASS_MEMBERS_COPY, THREAD_COPY } from '@/lib/format'
import { parentOfLine } from '@/lib/date-chats'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { listMessages, listThreadMembers } from '@/api/sdk.gen'
import { RemovePeople } from './remove-people'

export default async function RemovePeoplePage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const { id } = await params
  const session = { 'X-Page-Session': chatBoundary }
  const [{ thread }, info] = await Promise.all([
    orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 1 }, headers: session })),
    orNotFound(ask(listThreadMembers, { path: { threadId: id }, headers: session })),
  ])
  const members = info.members
    .filter((m) => !m.me && !m.coach && m.ref)
    .map((m) => ({ ref: m.ref as string, name: m.label, photoUrl: m.photoUrl, kin: parentOfLine(((m as unknown as { parentOf?: { playerId: string; name: string }[] }).parentOf ?? []).map((p) => p.name)) }))
  return (
    <EmeraldPage title={CLASS_MEMBERS_COPY.removePeople} size="default" titleSize="default" back={<EpBack href={`/messages/${id}/settings`} label={THREAD_COPY.settings} />}>
      <RemovePeople threadId={id} className={thread.title} members={members} chatBoundary={chatBoundary} />
    </EmeraldPage>
  )
}
