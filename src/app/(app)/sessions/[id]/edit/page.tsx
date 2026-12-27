import { redirect } from 'next/navigation'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSession, getRoster, listCourts } from '@/api/sdk.gen'
import { EditForm } from './edit-form'
import { editBlockedOf } from './edit-input'

export default async function EditSessionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireProviderPage()
  const { id } = await params
  const session = await orNotFound(ask(getCoachSession, { path: { sessionId: id } }))
  if (editBlockedOf(session, new Date())) redirect(`/sessions/${id}`)
  const [{ items: roster }, courts] = await Promise.all([
    orNotFound(ask(getRoster, { path: { sessionId: id } })),
    ask(listCourts).then((p) => p.items ?? [], () => []),
  ])
  return (
    <div className="mx-auto max-w-[730px] space-y-6">
      <EditForm session={session} roster={roster} courts={courts} />
    </div>
  )
}
