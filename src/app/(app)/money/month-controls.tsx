"use client"
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { MONEY_LINE_LABELS, monthLabel } from '@/lib/format'
import { toast } from 'sonner'

export function MonthControls({ months, selected }: { months: string[]; selected: string | null }) {
  const router = useRouter()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Period" className="h-10 rounded-xl border bg-white px-3 text-base sm:text-sm" value={selected ?? ''}
        onChange={(e) => router.push(e.target.value ? `/money?month=${e.target.value}` : '/money')}>
        <option value="">{MONEY_LINE_LABELS.last30Days}</option>
        {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
      </select>
      {selected && (
        <Button variant="outline" size="sm" onClick={async () => {
          try {
            const { filename, csv } = await call('money.monthCsv', { month: selected })
            const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
            const link = Object.assign(document.createElement('a'), { href: url, download: filename })
            link.click()
            URL.revokeObjectURL(url)
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not download.')
          }
        }}>{MONEY_LINE_LABELS.downloadCsv}</Button>
      )}
    </div>
  )
}
