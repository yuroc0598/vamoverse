"use client"
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { DetailLines } from '@/components/me-list'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { MoneyField, SelectField } from '@/components/ui/field'
import { withFrom } from '@/lib/back'
import { call, callConfirmingOverlap } from '@/lib/client/api'
import { CANCEL_WINDOW_OPTIONS } from '@/lib/cancel-options'
import type { DetailLine } from '@/lib/detail-lines'
import { PRICE_SHEET_COPY as C } from '@/lib/format'

interface Props { offeringId: string; title: string; lines: DetailLine[]; cancelWindowHours: number; origin?: string }

export function PriceSheetRow({ offeringId, title, lines, cancelWindowHours, origin }: Props) {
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
      const o = await call('offerings.get', { offeringId })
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
        if (!(await callConfirmingOverlap('offerings.update', { offeringId, priceCents }))) return
      }
      if (hours !== cancelWindowHours) await call('provider.update', { cancelWindowHours: hours })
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
    <li>
      <button type="button" onClick={start} data-log="lessons.openPrice" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
        <span className="min-w-0">
          <span className="block text-sm font-bold">{title}</span>
          <DetailLines lines={lines} />
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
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
            <Button className="w-full" disabled={pending} data-log="lessons.savePrice">{pending ? C.saving : C.save}</Button>
            <Link href={origin ? withFrom(`/offerings/${offeringId}`, origin) : `/offerings/${offeringId}`} className="block text-center text-sm font-medium text-clay-600 hover:underline">{C.allDetails}</Link>
          </form>
        ) : <p className="text-sm text-muted-foreground">…</p>}
      </Sheet>
    </li>
  )
}
