import { BackLink } from '@/components/back-to-me'
import { PERSON_COPY as C } from '@/lib/format'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getClient, getCoachPlayer, getCoachSettings } from '@/api/sdk.gen'
import { HistoryRows } from '../rows'

export default async function HistoryPage({ params }: { params: Promise<{ playerId: string }> }) {
  await requireProviderPage()
  const { playerId } = await params
  const [p, settings, client] = await Promise.all([orNotFound(ask(getCoachPlayer, { path: { playerId } })), ask(getCoachSettings), ask(getClient, { path: { playerId } })])
  const hitter = !settings.offersCoaching
  const here = `/people/${playerId}/history`
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BackLink href={`/people/${playerId}`} label={p.playerName} />
      <div className="px-1">
        <h1 className="text-2xl font-bold text-[#1D2124]">{hitter ? C.sessionHistory : C.lessonHistory}</h1>
        <p className="text-sm text-[#646B6F]">{p.playerName}</p>
      </div>
      <section aria-label={hitter ? C.sessionHistory : C.lessonHistory} className="rounded-2xl bg-white p-4">
        {client.history.length ? (
          <ul><HistoryRows rows={client.history} hitter={hitter} here={here} /></ul>
        ) : <p className="text-sm text-[#646B6F]">{hitter ? C.noSessionsYet : C.noHistory}</p>}
      </section>
    </div>
  )
}
