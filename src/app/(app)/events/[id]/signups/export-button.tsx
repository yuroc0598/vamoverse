"use client"
import { toast } from 'sonner'
import { ChevronRight } from 'lucide-react'
import { send } from '@/lib/client/actions'
import { exportEventRegistrations } from '@/api/sdk.gen'
import { REFUNDS_COPY as R } from '@/lib/format'

export function ExportCsvButton({ eventId }: { eventId: string }) {
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          const { filename, csv } = await send(exportEventRegistrations, { path: { eventId } })
          const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
          Object.assign(document.createElement('a'), { href: url, download: filename }).click()
          URL.revokeObjectURL(url)
        } catch (e) { toast.error(e instanceof Error ? e.message : 'Could not download.') }
      }}
      className="flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-2 text-left"
    >
      <span className="min-w-0">
        <span className="block truncate text-[16px] font-medium text-[#1D2124]">{R.exportCsv}</span>
        <span className="block truncate text-[13px] text-[#61686B]">{R.exportCsvSub}</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  )
}
