import { Check } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import type { BroadcastRecipient } from '@/lib/chat-actions'
import { childrenLine, recipientsCount, splitAudience } from '@/lib/broadcasts'
import { cn } from '@/lib/utils'

export function RecipientRow({ person, checked, onToggle }: { person: BroadcastRecipient; checked: boolean; onToggle: () => void }) {
  const kids = childrenLine(person.children)
  return (
    <button type="button" role="checkbox" aria-checked={checked} onClick={onToggle} data-log="chat.broadcast.toggle"
      className="flex min-h-[60px] w-full items-center gap-3 px-1 py-2 text-left">
      <Avatar name={person.name} photoUrl={person.photoUrl} size={44} shape="round" />
      <span className="min-w-0 flex-1">
        <b className={cn('block truncate text-[15px] font-semibold', EP.text.title)}>{person.name}</b>
        {kids && <span className="block truncate text-sm text-emerald-pearl-readable">{kids}</span>}
      </span>
      <span aria-hidden className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2',
        checked ? 'border-emerald-pearl-emerald-green bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint text-transparent')}>
        <Check className="h-4 w-4" strokeWidth={3} />
      </span>
    </button>
  )
}

export function BroadcastRecipients({ audience, selected, max, word, onToggle, onDone }: {
  audience: BroadcastRecipient[]
  selected: Set<string>
  max: number
  word: string
  onToggle: (userId: string) => void
  onDone: () => void
}) {
  const { active, former } = splitAudience(audience)
  return (
    <div className="space-y-4">
      <p className="text-sm text-emerald-pearl-readable">{recipientsCount(selected.size, max)}</p>
      <div className="divide-y divide-emerald-pearl-jade-mint/30">
        {active.map((p) => <RecipientRow key={p.userId} person={p} checked={selected.has(p.userId)} onToggle={() => onToggle(p.userId)} />)}
      </div>
      {former.length > 0 && (
        <>
          <h3 className={cn('text-[15px] font-semibold', EP.text.title)}>Former {word}</h3>
          <div className="divide-y divide-emerald-pearl-jade-mint/30">
            {former.map((p) => <RecipientRow key={p.userId} person={p} checked={selected.has(p.userId)} onToggle={() => onToggle(p.userId)} />)}
          </div>
        </>
      )}
      <EpButton onClick={onDone} data-log="chat.broadcast.done">Done</EpButton>
    </div>
  )
}
