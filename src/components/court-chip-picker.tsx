import { cn } from '@/lib/utils'
import type { Court } from '@/server/modules/providers/courts'

export function CourtChipPicker({ courts, courtId, onChange }: {
  courts: Court[]; courtId: string; onChange: (id: string) => void
}) {
  const homes = courts.filter((c) => c.active !== false)
  const chip = (selected: boolean) => cn('rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
    selected ? 'border-clay-500 bg-clay-500 text-white' : 'border-gray-200 bg-white hover:bg-gray-50')
  return (
    <div role="radiogroup" aria-label="Court" className="flex flex-wrap gap-2">
      {homes.map((court) => (
        <button key={court.id} type="button" role="radio" aria-checked={courtId === court.id}
          data-court-chip={court.id} onClick={() => onChange(court.id)} className={chip(courtId === court.id)}>
          {court.name}
        </button>
      ))}
      <button type="button" role="radio" aria-checked={courtId === ''} data-court-chip=""
        onClick={() => onChange('')} className={chip(courtId === '')}>
        Somewhere else
      </button>
    </div>
  )
}
