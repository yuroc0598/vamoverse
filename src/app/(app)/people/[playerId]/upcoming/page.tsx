import { BackLink } from '@/components/back-to-me'
import { PERSON_COPY as C } from '@/lib/format'
import { orNotFound, requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getClient, getCoachPlayer } from '@/api/sdk.gen'
import { UpcomingRows } from '../rows'

export default async function UpcomingPage({ params }: { params: Promise<{ playerId: string }> }) {
  await requireProviderPage()
  const { playerId } = await params
  const [p, client] = await Promise.all([
    orNotFound(ask(getCoachPlayer, { path: { playerId } })),
    ask(getClient, { path: { playerId } }),
  ])
  const here = `/people/${playerId}/upcoming`
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <BackLink href={`/people/${playerId}`} label={p.playerName} />
      <div className="px-1">
        <h1 className="text-2xl font-bold text-[#1D2124]">{C.upcoming}</h1>
        <p className="text-sm text-[#646B6F]">{p.playerName}</p>
      </div>
      <section aria-label={C.upcoming} className="rounded-2xl bg-white p-4">
        {client.lessons.length ? (
          <ul><UpcomingRows rows={client.lessons} here={here} /></ul>
        ) : <p className="text-sm text-[#646B6F]">{C.nothingComingUp}</p>}
      </section>
    </div>
  )
}
