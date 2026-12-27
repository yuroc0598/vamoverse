import { MOVE_COACH_COPY } from '@/lib/move-format'
import type { MoveCard } from '@/lib/moves-api'

export function answerWord(answer: string | null): string {
  if (answer === 'yes') return MOVE_COACH_COPY.accepted
  if (answer === 'no') return MOVE_COACH_COPY.declined
  if (answer === 'told') return 'Told'
  if (answer === 'seen') return 'Seen'
  return MOVE_COACH_COPY.noAnswerYet
}

export function WhoAnswered({ card }: { card: MoveCard }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-muted-foreground">{MOVE_COACH_COPY.whoAnswered}</summary>
      <ul className="mt-1 space-y-0.5 text-sm">
        {card.players.map((p) => <li key={p.playerId}>{p.name} · {answerWord(p.answer)}</li>)}
      </ul>
    </details>
  )
}
