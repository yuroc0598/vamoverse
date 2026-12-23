"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { SelectField, TextField } from '@/components/ui/field'
import { useAction } from '@/lib/client/actions'
import { clearMatchResult, makeDraw, publishDraw, scheduleMatch, setMatchResult, setSeeds as setSeedsOp } from '@/api/sdk.gen'
import { DRAW_COPY, DRAW_FORMAT_LABELS, MATCH_OUTCOME_LABELS } from '@/lib/events-format'
import { zonedToUtc } from '@/lib/time'
import { ask } from '@/lib/client/ask'

type Format = 'single_elimination' | 'round_robin'

export function DrawControls({ optionId, status, format, entries }: { optionId: string; status: 'draft' | 'published'; format: Format; entries: { key: string; label: string; seed: number | null }[] }) {
  const router = useRouter()
  const generate = useAction(makeDraw, { success: 'Draft draw made' })
  const setSeeds = useAction(setSeedsOp)
  const publish = useAction(publishDraw, { success: 'Draw published; players were told' })
  const [f, setF] = useState<Format>(format)
  const [seeding, setSeeding] = useState<'rating' | 'random'>('rating')
  const [order, setOrder] = useState(entries.map((e) => e.key))
  if (status === 'published') return null
  const move = (i: number, by: number) => setOrder((o) => { const n = [...o]; const j = i + by; if (j < 0 || j >= n.length) return o; [n[i], n[j]] = [n[j], n[i]]; return n })
  const label = (key: string) => entries.find((e) => e.key === key)?.label ?? key
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <SelectField label="Format" value={f} onChange={(e) => setF(e.target.value as Format)} options={Object.entries(DRAW_FORMAT_LABELS).map(([value, l]) => ({ value, label: l }))} />
        <SelectField label="Seeding" value={seeding} onChange={(e) => setSeeding(e.target.value as 'rating')} options={[{ value: 'rating', label: DRAW_COPY.seedingRating }, { value: 'random', label: DRAW_COPY.seedingRandom }]} />
        <Button variant="outline" disabled={generate.pending} onClick={async () => { if (await generate.run({ path: { optionId }, body: { format: f, seeding } })) router.refresh() }}>{entries.length ? DRAW_COPY.regenerate : DRAW_COPY.generate}</Button>
        {entries.length > 0 && <Button disabled={publish.pending} onClick={async () => { if (await ask('Publish the draw? Players are told, and the draw can’t be remade.') && (await publish.run({ path: { optionId } }))) router.refresh() }}>{DRAW_COPY.publish}</Button>}
      </div>
      {entries.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer">Change seeds by hand</summary>
        <ol className="mt-2 space-y-1">
          {order.map((key, i) => (
            <li key={key} className="flex items-center gap-2">
              <span className="w-6 text-right text-muted-foreground">{i + 1}.</span><span className="flex-1">{label(key)}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => move(i, -1)} aria-label="Up">↑</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => move(i, 1)} aria-label="Down">↓</Button>
            </li>
          ))}
        </ol>
        <Button className="mt-2" size="sm" disabled={setSeeds.pending} onClick={async () => { if (await setSeeds.run({ path: { optionId }, body: { order } })) router.refresh() }}>Save seeds</Button>
      </details>}
    </div>
  )
}

function parseScore(text: string): { sets: { a: number; b: number; tiebreak: number | null }[]; matchTiebreak: { a: number; b: number } | null } | null {
  const sets: { a: number; b: number; tiebreak: number | null }[] = []
  let matchTiebreak: { a: number; b: number } | null = null
  for (const part of text.trim().split(/\s+/).filter(Boolean)) {
    const tb = /^\[(\d+)-(\d+)\]$/.exec(part)
    if (tb) { matchTiebreak = { a: Number(tb[1]), b: Number(tb[2]) }; continue }
    const set = /^(\d)-(\d)(?:\((\d+)\))?$/.exec(part)
    if (!set) return null
    sets.push({ a: Number(set[1]), b: Number(set[2]), tiebreak: set[3] ? Number(set[3]) : null })
  }
  return { sets, matchTiebreak }
}

export function MatchControls({ match, timezone }: { match: { id: string; a: string; b: string; ready: boolean; completed: boolean; courtLabel: string | null }; timezone: string }) {
  const router = useRouter()
  const schedule = useAction(scheduleMatch, { success: 'Saved' })
  const result = useAction(setMatchResult, { success: 'Result saved' })
  const clear = useAction(clearMatchResult, { success: 'Result cleared' })
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [court, setCourt] = useState(match.courtLabel ?? '')
  const [score, setScore] = useState('')
  const [outcome, setOutcome] = useState<'completed' | 'retired' | 'walkover' | 'default'>('completed')
  const [winner, setWinner] = useState<'a' | 'b'>('a')
  const parsed = parseScore(score)
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-court-500">Time, court, result</summary>
      <div className="mt-2 space-y-2">
        <div className="grid grid-cols-3 gap-2">
          <TextField label="Day" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <TextField label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          <TextField label="Court" value={court} maxLength={40} onChange={(e) => setCourt(e.target.value)} />
        </div>
        <Button size="sm" variant="outline" disabled={schedule.pending} onClick={async () => {
          const startsAt = date && time ? zonedToUtc(date, time, timezone).toISOString() : null
          if (await schedule.run({ path: { matchId: match.id }, body: { startsAt, courtLabel: court || null } })) router.refresh()
        }}>Save time and court</Button>
        {match.ready && (
          <>
            <div className="grid grid-cols-3 gap-2">
              <SelectField label="Winner" value={winner} onChange={(e) => setWinner(e.target.value as 'a')} options={[{ value: 'a', label: match.a }, { value: 'b', label: match.b }]} />
              <SelectField label="Outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as 'completed')}
                options={(['completed', 'retired', 'walkover', 'default'] as const).map((value) => ({ value, label: MATCH_OUTCOME_LABELS[value] }))} />
              <TextField label={`Score (${match.a.split(' ')[0]} first)`} placeholder="6-4 3-6 [10-8]" value={score} onChange={(e) => setScore(e.target.value)} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={result.pending || (!parsed && outcome !== 'walkover')} onClick={async () => {
                const s = outcome === 'walkover' ? null : parsed
                if (await result.run({ path: { matchId: match.id }, body: { outcome, winner, sets: s?.sets.length ? s.sets : null, matchTiebreak: s?.matchTiebreak ?? null } })) router.refresh()
              }}>Save result</Button>
              {match.completed && <Button size="sm" variant="ghost" disabled={clear.pending} onClick={async () => { if (await clear.run({ path: { matchId: match.id } })) router.refresh() }}>Clear result</Button>}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
