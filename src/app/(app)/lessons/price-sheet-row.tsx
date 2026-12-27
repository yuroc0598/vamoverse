"use client"
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { Sheet } from '@/components/sheet'
import { MoneyField, SelectField } from '@/components/ui/field'
import { withFrom } from '@/lib/back'
import { send, sendWithQuestions } from '@/lib/client/actions'
import { getOffering, updateCoachSettings, updateOffering } from '@/api/sdk.gen'
import { CANCEL_WINDOW_OPTIONS } from '@/lib/cancel-options'
import type { DetailLine } from '@/lib/detail-lines'
import { PRICE_SHEET_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { EP_ROW_LINK, EpDetailLines } from './ep-rows'

interface Props { offeringId: string; title: string; lines: DetailLine[]; cancelWindowHours: number; origin?: string; icon?: React.ReactNode }

export function PriceSheetRow({ offeringId, title, lines, cancelWindowHours, origin, icon }: Props) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState<{ priceCents: number; durationMinutes: number } | null>(null)
  const [priceCents, setPriceCents] = useState<number | null>(null)
  const [hours, setHours] = useState(cancelWindowHours)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  async function start() {
    setHours(cancelWindowHours)
    setOpen(true)
    try {
      const o = await send(getOffering, { path: { offeringId } })
      setLoaded({ priceCents: o.priceCents, durationMinutes: o.durationMinutes })
      setPriceCents(o.priceCents)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setOpen(false)
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!loaded) return
    setPending(true)
    try {
      if (priceCents !== null && priceCents !== loaded.priceCents) {
        if (!(await sendWithQuestions(updateOffering, { path: { offeringId }, body: { priceCents } }))) return
      }
      if (hours !== cancelWindowHours) await send(updateCoachSettings, { body: { cancelWindowHours: hours } })
      setOpen(false)
      toast.success(C.saved)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <li className={EP.row}>
      <button type="button" onClick={start} data-log="lessons.openPrice" className={EP_ROW_LINK}>
        {icon}
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm font-bold', EP.text.title)}>{title}</span>
          <EpDetailLines lines={lines} />
        </span>
        <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.link)} aria-hidden />
      </button>
      <Sheet title={title} open={open} onClose={close}>
        {loaded ? (
          <form onSubmit={save} className="space-y-4">
            <MoneyField label={C.price} cents={priceCents} onCents={(v) => setPriceCents(v)} />
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{C.length}</p>
              <p className="text-sm text-muted-foreground">{C.minutes.replace('{n}', String(loaded.durationMinutes))}</p>
            </div>
            <SelectField label={C.freeCancel} value={String(hours)} options={CANCEL_WINDOW_OPTIONS} onChange={(e) => setHours(Number(e.target.value))} />
            <EpButton surface="sheet" variant="primary" type="submit" className="w-full" disabled={pending} data-log="lessons.savePrice">{pending ? C.saving : C.save}</EpButton>
            <Link href={origin ? withFrom(`/offerings/${offeringId}`, origin) : `/offerings/${offeringId}`} className={cn('block text-center text-sm font-medium hover:underline', EP.text.link)}>{C.allDetails}</Link>
          </form>
        ) : <p className="text-sm text-muted-foreground">…</p>}
      </Sheet>
    </li>
  )
}
