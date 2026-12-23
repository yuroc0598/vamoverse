import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { DRAW_COPY, DRAW_FORMAT_LABELS, MATCH_STATUS_LABELS } from '@/lib/events-format'
import { formatDateTime } from '@/lib/time'
import { currentVisitor, orNotFound } from '@/web/guards'
import { ask } from '@/web/ask'
import { getDraw, getEvent, getHostedEvent } from '@/api/sdk.gen'
import type { DrawEntry, DrawMatch } from '@/api/types.gen'
import { DrawControls, MatchControls } from './draw-controls'

export const metadata: Metadata = { title: 'Draw · Vamoverse' }

const names = (e: DrawEntry | null) => (e ? e.names.join(' / ') : 'To be decided')
type MatchView = DrawMatch

export default async function DrawPage({ params }: { params: Promise<{ id: string; optionId: string }> }) {
  const { id, optionId } = await params
  const visitor = await currentVisitor()
  const page = await orNotFound(ask(getEvent, { path: { eventId: id }, query: {} }))
  const draw = await ask(getDraw, { path: { eventId: id, optionId } }).catch(() => null)
  if (!draw) {
    const host = visitor ? await ask(getHostedEvent, { path: { eventId: id } }).catch(() => null) : null
    const option = host?.options.find((o) => o.id === optionId && o.division)
    if (!host?.permissions.canRunDraw || !option) notFound()
    return (
      <section className="space-y-3 rounded-2xl border bg-white p-6">
        <Link href={`/events/${id}`} className="text-sm text-muted-foreground hover:underline">{page.event.title}</Link>
        <h1 className="text-2xl font-bold">{option.label}</h1>
        <p className="text-sm text-muted-foreground">{option.division!.entries} entered{option.division!.unpaired ? ` · ${option.division!.unpaired} without a partner (${DRAW_COPY.unpaired.toLowerCase()})` : ''}</p>
        <DrawControls optionId={optionId} status="draft" format="single_elimination" entries={[]} />
      </section>
    )
  }
  const tz = page.event.timezone
  const can = draw.permissions
  const side = (m: MatchView, s: 'a' | 'b') => {
    const e = m[s]
    return (
      <div className={`flex justify-between gap-2 ${m.winner === s ? 'font-semibold' : m.winner ? 'text-muted-foreground' : ''}`}>
        <span>{e?.seed && e.key !== 'bye' ? <span className="mr-1 text-xs text-muted-foreground">[{e.seed}]</span> : null}{names(e)}
          {e?.noPhotos?.some(Boolean) && <span className="ml-1 rounded bg-red-50 px-1 text-xs text-red-700">No photos</span>}</span>
      </div>
    )
  }
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border bg-white p-6">
        <Link href={`/e/${id}`} className="text-sm text-muted-foreground hover:underline">{page.event.title}</Link>
        <h1 className="text-2xl font-bold">{draw.divisionLabel}</h1>
        <p className="text-sm text-muted-foreground">{DRAW_FORMAT_LABELS[draw.format]} · {draw.entries.length} entries{draw.status === 'draft' ? ' · draft (only hosts see it)' : ''}</p>
        {can.canRunDraw && <div className="mt-4"><DrawControls key={draw.entries.map((e) => `${e.key}:${e.seed}`).join()} optionId={optionId} status={draw.status} format={draw.format} entries={draw.entries.map((e) => ({ key: e.key, label: names(e), seed: e.seed }))} /></div>}
      </section>
      {draw.standings && (
        <section className="rounded-2xl border bg-white p-6">
          <h2 className="mb-2 font-semibold">Standings</h2>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th>#</th><th>Player</th><th>W–L</th><th>Sets</th><th>Games</th></tr></thead>
            <tbody>{draw.standings.map((s) => (
              <tr key={s.entry.key} className="border-t"><td>{s.rank}</td><td>{names(s.entry)}</td><td>{s.wins}–{s.losses}</td><td>{s.setsWon}–{s.setsLost}</td><td>{s.gamesWon}–{s.gamesLost}</td></tr>
            ))}</tbody>
          </table>
        </section>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {draw.rounds.map((round) => (
          <section key={round.round} className="space-y-2 rounded-2xl border bg-white p-4">
            <h2 className="font-semibold">{round.label}</h2>
            {round.matches.map((m) => (
              <div key={m.id} className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm">
                {side(m, 'a')}
                {side(m, 'b')}
                <p className="text-xs text-muted-foreground">
                  {m.scoreLabel ?? (m.startsAt ? `${formatDateTime(m.startsAt, tz)}${m.courtLabel ? ` · ${m.courtLabel}` : ''}` : MATCH_STATUS_LABELS[m.status])}
                </p>
                {can.canScore && m.outcome !== 'bye' && <MatchControls match={{ id: m.id, a: names(m.a), b: names(m.b), ready: Boolean(m.a && m.b), completed: m.status === 'completed', courtLabel: m.courtLabel }} timezone={tz} />}
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
