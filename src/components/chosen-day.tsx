import { chosenDayFacts, type CampDayFacts } from '@/lib/chosen-day'

export function ChosenDay({ day, timeZone }: { day: CampDayFacts | undefined; timeZone: string }) {
  const facts = chosenDayFacts(day, timeZone)
  if (!facts) return null
  return (
    <section aria-label="Camp day" className="rounded-2xl border bg-white p-5 text-sm">
      <dl className="space-y-1">
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Day</dt><dd className="text-right font-semibold">{facts.day}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Status</dt><dd className="text-right font-semibold">{facts.status}</dd></div>
      </dl>
    </section>
  )
}
