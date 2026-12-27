'use client'
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Plus } from 'lucide-react'
import { Sheet } from '@/components/sheet'
import { Button } from '@/components/ui/button'
import { send } from '@/lib/client/actions'
import { choose } from '@/lib/client/choose'
import { updateCoachSettings } from '@/api/sdk.gen'
import { PRICE_SHEET_COPY as S, PRICES_COPY as C, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

export type PriceKind = 'private' | 'semi_private' | 'group' | 'hitting'

export interface RateData {
  kind: PriceKind
  cents: number | null
  minutes: number | null
}

export interface PackData {
  id: string
  name: string
  credits: number
  kinds: Array<string>
  priceCents: number
}

const RATE_KEY: Record<PriceKind, 'ratePrivateCents' | 'rateSemiPrivateCents' | 'rateGroupCents' | 'rateHittingCents'> = {
  private: 'ratePrivateCents', semi_private: 'rateSemiPrivateCents', group: 'rateGroupCents', hitting: 'rateHittingCents',
}

const PER_PLAYER: Record<PriceKind, boolean> = { private: false, semi_private: true, group: true, hitting: false }

function titleOf(kind: PriceKind, minutes: number | null): string {
  if (kind === 'semi_private') return C.groupTwo
  if (kind === 'group') return S.group
  if (kind === 'hitting') return minutes != null ? `${S.hitting} ${minutes} min` : S.hitting
  return minutes != null ? `Private ${minutes} min` : S.private
}

function parseCents(text: string): number | null {
  const match = text.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/)
  if (!match) return null
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0)
}

function kindLabels(kinds: Array<string>): string {
  const labels = kinds.map((k) => (k === 'private' ? C.kindPrivate : k === 'hitting' ? C.kindHitting : k === 'semi_private' ? C.groupTwo : C.kindGroup))
  return [...new Set(labels)].join(' · ')
}

function PriceSheet({ rate, title, cancelNote, onDone }: { rate: RateData; title: string; cancelNote: string; onDone: () => void }) {
  const router = useRouter()
  const [text, setText] = useState(rate.cents == null ? '' : String(rate.cents / 100))
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const cents = parseCents(text)
  const perPlayer = PER_PLAYER[rate.kind]
  const label = perPlayer ? C.pricePerPlayer : S.price

  async function save() {
    if (cents == null || pending) return
    setPending(true)
    setError(null)
    try {
      await send(updateCoachSettings, { body: { [RATE_KEY[rate.kind]]: cents } })
      onDone()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^[\w.]+: /, '') : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    const confirmed = (await choose(title, { remove: C.remove, cancel: C.cancel }, ['remove', 'cancel'], C.removeTitle, { tones: { remove: 'danger' } })) === 'remove'
    if (!confirmed || pending) return
    setPending(true)
    setError(null)
    try {
      await send(updateCoachSettings, { body: { [RATE_KEY[rate.kind]]: null } })
      onDone()
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^[\w.]+: /, '') : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-4">
      {(rate.kind === 'private' || rate.kind === 'hitting') && rate.minutes != null && (
        <p className="text-sm"><span className="text-muted-foreground">{S.length}: </span><span className="font-medium">{rate.minutes} min</span></p>
      )}
      <div className="space-y-1">
        <label className="text-sm font-medium" htmlFor="price-cents">{label}</label>
        <input id="price-cents" value={text} onChange={(e) => { setText(e.target.value); setError(null) }} inputMode="decimal" autoComplete="off"
          aria-invalid={Boolean(error)} className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
      <p className="text-xs text-muted-foreground">{cancelNote}</p>
      <p className="text-xs text-muted-foreground">{C.priceKeeps}</p>
      <Button className="w-full" disabled={pending || cents == null} onClick={() => void save()} data-log="prices.save">{pending ? C.saving : C.save}</Button>
      {rate.cents != null && (
        <button type="button" disabled={pending} onClick={() => void remove()} data-log="prices.remove" className="flex min-h-11 w-full items-center justify-center text-sm font-medium text-emerald-pearl-alert-red">{C.remove}</button>
      )}
    </div>
  )
}

const CARD = "rounded-2xl bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-4 [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ECEEEE] [&>li:not(:last-child)]:after:content-['']"

export function PricesClient({ rates, packs, allHref, cancelNote, hitting }: { rates: RateData[]; packs: PackData[]; allHref: string; cancelNote: string; hitting: boolean }) {
  const [sheet, setSheet] = useState<{ kind: PriceKind } | { add: true } | null>(null)
  const close = () => setSheet(null)
  const set = rates.filter((r) => r.cents != null)
  const missing = rates.filter((r) => r.cents == null).map((r) => r.kind)
  const adding = sheet && 'add' in sheet ? sheet : null
  const editing = sheet && 'kind' in sheet ? rates.find((r) => r.kind === sheet.kind) ?? null : null
  const [addKind, setAddKind] = useState<PriceKind | null>(null)
  const openAdd = () => { setAddKind(null); setSheet({ add: true }) }
  return (
    <div className="space-y-6">
      <ul className={CARD}>
        {set.map((rate) => (
          <li key={rate.kind}>
            <button type="button" onClick={() => setSheet({ kind: rate.kind })} data-log={`prices.row.${rate.kind}`}
              className="flex min-h-[56px] w-full items-center gap-3 px-4 text-left">
              <span className="min-w-0 flex-1 truncate text-[17px]">{titleOf(rate.kind, rate.minutes)}</span>
              <span className="shrink-0 text-[15px] text-muted-foreground">{formatMoney(rate.cents!)}{PER_PLAYER[rate.kind] ? ` ${C.perPlayer}` : ''}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
        {missing.length > 0 && (
          <li>
            <button type="button" onClick={openAdd} data-log="prices.add"
              className="flex min-h-[56px] w-full items-center gap-3 px-4 text-left">
              <Plus className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[17px]">{C.addPrice}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        )}
      </ul>

      <section aria-label={hitting ? C.hittingPacks : C.lessonPacks}>
        <h2 className="mb-3 px-1 text-lg font-semibold">{hitting ? C.hittingPacks : C.lessonPacks}</h2>
        <ul className={CARD}>
          {packs.map((pack) => (
            <li key={pack.id}>
              <Link href={`/me/prices/packs/${pack.id}`} data-log="prices.pack"
                className="flex min-h-[56px] w-full items-center gap-3 px-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[17px]">{pack.name}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">{pack.credits} {hitting ? `session${pack.credits === 1 ? '' : 's'}` : `lesson${pack.credits === 1 ? '' : 's'}`} · {kindLabels(pack.kinds)}</span>
                </span>
                <span className="shrink-0 text-[15px] text-muted-foreground">{formatMoney(pack.priceCents)}</span>
                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
          <li>
            <Link href="/me/prices/packs/new" data-log="prices.newPack" className="flex min-h-[56px] w-full items-center gap-3 px-4">
              <Plus className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-[17px]">{C.newPack}</span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        </ul>
      </section>

      <ul className={CARD}>
        <li>
          <Link href={allHref} data-log="prices.all" className="flex min-h-[56px] w-full items-center gap-3 px-4">
            <span className="min-w-0 flex-1 truncate text-[17px]">{hitting ? C.allHittingPacks : C.allLessonsPacks}</span>
            <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      </ul>

      <Sheet title={editing ? titleOf(editing.kind, editing.minutes) : C.addPrice} open={sheet !== null} onClose={close}>
        {editing && <PriceSheet key={editing.kind} rate={editing} title={titleOf(editing.kind, editing.minutes)} cancelNote={cancelNote} onDone={close} />}
        {adding && (addKind ? (
          <PriceSheet key={addKind} rate={rates.find((r) => r.kind === addKind) ?? { kind: addKind, cents: null, minutes: null }} title={titleOf(addKind, rates.find((r) => r.kind === addKind)?.minutes ?? null)} cancelNote={cancelNote} onDone={close} />
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">{C.pickKind}</p>
            {missing.map((kind) => (
              <button key={kind} type="button" onClick={() => setAddKind(kind)} data-log={`prices.add.${kind}`}
                className={cn('flex min-h-11 w-full items-center rounded-xl border px-4 text-left text-[15px] font-medium')}>
                {titleOf(kind, rates.find((r) => r.kind === kind)?.minutes ?? null)}
              </button>
            ))}
          </div>
        ))}
      </Sheet>
    </div>
  )
}
