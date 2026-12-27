import { redirect } from 'next/navigation'
import { ME_TABS_COPY } from '@/lib/format'
import { knownKeeps, studentOptions } from '@/lib/student-label'
import { originBack } from '@/lib/return-origin'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask, everything } from '@/web/ask'
import { getCoachSession, getOffering, getRoster, searchClients } from '@/api/sdk.gen'
import { SessionManageBody } from './session-body'

export default async function ManageSessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; saved?: string }> }) {
  const { from, saved } = await searchParams
  const back = originBack(from, { href: '/calendar', label: ME_TABS_COPY.calendar })
  await requireProviderPage()
  const { id } = await params
  const session = await orNotFound(ask(getCoachSession, { path: { sessionId: id } }))
  if (id.startsWith('evd_')) redirect(`/events/${session.offeringId}/days/${id}${from ? `?from=${encodeURIComponent(from)}` : ''}`)
  const [{ items: roster }, clients] = await Promise.all([orNotFound(ask(getRoster, { path: { sessionId: id } })), everything(searchClients, { body: {} })])
  const upcoming = !session.oneTime && session.actions.change
    ? (await ask(getOffering, { path: { offeringId: session.offeringId } }).catch(() => null))?.upcoming ?? []
    : []
  const lastDate = session.oneTime || !upcoming.some((u) => new Date(u.startsAt).getTime() > new Date(session.startsAt).getTime() && u.status === 'scheduled')
  const bookedIds = new Set(roster.filter((r) => !knownKeeps(r.status)).map((r) => r.playerId))
  const known = studentOptions(clients.filter((c) => !bookedIds.has(c.playerId) && (session.audience === 'juniors' ? c.junior : session.audience === 'adults' ? !c.junior : true)))
  return (
    <div className="mx-auto max-w-[730px] space-y-6">
      {saved === '1' && <p className="rounded-xl bg-green-50 p-4 text-sm font-medium text-green-900">Saved.</p>}
      <SessionManageBody session={session} roster={roster} known={known} studentIds={clients.map((c) => c.playerId)} lastDate={lastDate} back={back} />
    </div>
  )
}
