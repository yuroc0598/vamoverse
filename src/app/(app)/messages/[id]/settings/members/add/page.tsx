import { EpBack } from '@/components/emerald/controls'
import { EmeraldPage } from '@/components/emerald/page'
import { CLASS_MEMBERS_COPY, THREAD_COPY } from '@/lib/format'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { listChatGroupPeople, listMessages, listThreadMembers } from '@/api/sdk.gen'
import { AddPeople } from './add-people'

export default async function AddPeoplePage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const { id } = await params
  const session = { 'X-Page-Session': chatBoundary }
  const [{ thread }, info, pool] = await Promise.all([
    orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 1 }, headers: session })),
    orNotFound(ask(listThreadMembers, { path: { threadId: id }, headers: session })),
    ask(listChatGroupPeople, { headers: session }).catch(() => null),
  ])
  const inChat = new Set(info.members.map((m) => m.username).filter(Boolean))
  const people = (pool?.people ?? [])
    .filter((p) => !inChat.has(p.username))
    .map((p) => ({ userId: p.userId, name: p.name, photoUrl: p.photoUrl }))
  void thread
  return (
    <EmeraldPage title={CLASS_MEMBERS_COPY.addPeople} size="default" titleSize="default" back={<EpBack href={`/messages/${id}/settings`} label={THREAD_COPY.settings} />}>
      <AddPeople threadId={id} people={people} settingsHref={`/messages/${id}/settings`} chatBoundary={chatBoundary} />
    </EmeraldPage>
  )
}
