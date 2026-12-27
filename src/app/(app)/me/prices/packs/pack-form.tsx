'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ProfileSwitch } from '@/components/profile-switch'
import { send } from '@/lib/client/actions'
import { addPackage, changePackage } from '@/api/sdk.gen'
import { PRICES_COPY as C, countText, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

export type PackKind = 'private' | 'semi_private' | 'group' | 'hitting'
export type PackValid = 90 | 180 | 365 | null

export interface PackFormData {
  id: string
  name: string
  credits: number
  kinds: PackKind[]
  priceCents: number
  durationMinutes: number | null
  validDays: number | null
  active: boolean
}

const KIND_LABEL: Record<PackKind, string> = { private: C.kindPrivate, semi_private: C.groupTwo, group: C.kindGroup, hitting: C.kindHitting }
const LENGTHS = [60, 90, 120]
const VALIDS: Array<{ days: PackValid; label: string }> = [
  { days: 90, label: C.validQuarter },
  { days: 180, label: C.validHalf },
  { days: 365, label: C.validYear },
  { days: null, label: C.validNever },
]

function parseCents(text: string): number | null {
  const match = text.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/)
  if (!match) return null
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || 0)
}

function validOf(days: number | null): PackValid {
  if (days == null) return null
  if (days <= 120) return 90
  if (days <= 270) return 180
  return 365
}

const chip = (on: boolean) => cn('flex h-11 shrink-0 items-center rounded-[10px] border px-3 text-sm font-semibold', on ? 'border-transparent bg-emerald-pearl-emerald-green text-white' : 'border-emerald-pearl-jade-mint/30 bg-white text-emerald-pearl-text-on-white')

export function PackForm({ pack, defaultKind }: { pack: PackFormData | null; defaultKind: PackKind }) {
  const router = useRouter()
  const [name, setName] = useState(pack?.name ?? '')
  const [kinds, setKinds] = useState<PackKind[]>(pack?.kinds.length ? pack.kinds : [defaultKind])
  const [minutes, setMinutes] = useState(pack?.durationMinutes ?? 60)
  const [credits, setCredits] = useState(pack?.credits ?? 10)
  const [price, setPrice] = useState(pack ? String(pack.priceCents / 100) : '')
  const [valid, setValid] = useState<PackValid>(pack ? validOf(pack.validDays) : 180)
  const [active, setActive] = useState(pack?.active ?? true)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const cents = parseCents(price)
  const needsLength = kinds.some((k) => k === 'private' || k === 'hitting')
  const ready = name.trim().length > 0 && kinds.length > 0 && cents != null && cents >= 100
  const [kindsTouched, setKindsTouched] = useState(false)
  const [validTouched, setValidTouched] = useState(false)

  const toggleKind = (kind: PackKind) => { setKindsTouched(true); setKinds((current) => (current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind])) }

  async function save() {
    if (!ready || pending) return
    setPending(true)
    setError(null)
    const outKinds = pack && !kindsTouched ? pack.kinds : kinds
    const outValid = pack && !validTouched ? pack.validDays : valid
    try {
      if (pack) {
        await send(changePackage, { path: { packageId: pack.id }, body: { name: name.trim(), credits, kinds: outKinds, priceCents: cents!, durationMinutes: needsLength ? minutes : null, validDays: outValid, active } })
      } else {
        await send(addPackage, { body: { name: name.trim(), credits, kinds, priceCents: cents!, durationMinutes: needsLength ? minutes : null, validDays: valid, active } })
      }
      router.push('/me/prices')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^[\w.]+: /, '') : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <label className="text-sm font-medium" htmlFor="pack-name">{C.packName}</label>
        <input id="pack-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off"
          className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">{C.lessonType}</p>
        <div className="flex flex-wrap gap-2">
          {(['private', 'semi_private', 'group', 'hitting'] as const).map((kind) => (
            <button key={kind} type="button" aria-pressed={kinds.includes(kind)} onClick={() => toggleKind(kind)} className={chip(kinds.includes(kind))}>{KIND_LABEL[kind]}</button>
          ))}
        </div>
      </div>
      {needsLength && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{C.packLength}</p>
          <div className="flex gap-2">
            {LENGTHS.map((length) => (
              <button key={length} type="button" aria-pressed={minutes === length} onClick={() => setMinutes(length)} className={chip(minutes === length)}>{length} min</button>
            ))}
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{C.packCount}</p>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Fewer lessons" disabled={credits <= 1} onClick={() => setCredits((n) => Math.max(1, n - 1))} className="flex min-h-11 min-w-11 items-center justify-center rounded-xl border disabled:opacity-40"><Minus className="h-4 w-4" aria-hidden /></button>
          <span className="min-w-8 text-center text-[15px] font-semibold" aria-live="polite">{credits}</span>
          <button type="button" aria-label="More lessons" disabled={credits >= 100} onClick={() => setCredits((n) => Math.min(100, n + 1))} className="flex min-h-11 min-w-11 items-center justify-center rounded-xl border disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden /></button>
        </div>
      </div>
      <div className="space-y-1 rounded-2xl border bg-white p-4">
        <label className="text-sm font-medium" htmlFor="pack-price">{countText(C.totalPrice, credits)}</label>
        <input id="pack-price" value={price} onChange={(e) => { setPrice(e.target.value); setError(null) }} inputMode="decimal" autoComplete="off"
          aria-invalid={Boolean(error)} className="flex h-11 w-full rounded-xl border border-input bg-background px-4 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-clay-500 sm:text-sm" />
        {cents != null && <p className="text-xs text-muted-foreground">{C.perLesson.replace('{amount}', formatMoney(Math.round(cents / credits)))}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">{C.validFor}</p>
        <div className="flex flex-wrap gap-2">
          {VALIDS.map((option) => (
            <button key={option.label} type="button" aria-pressed={valid === option.days} onClick={() => { setValidTouched(true); setValid(option.days) }} className={chip(valid === option.days)}>{option.label}</button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <p className="text-sm font-medium">{C.showOnProfile}</p>
          <ProfileSwitch checked={active} onChange={setActive} label={C.showOnProfile} />
        </div>
        <p className="text-xs text-muted-foreground">{C.showOnProfileNote}</p>
      </div>
      <Button className="w-full" disabled={pending || !ready} onClick={() => void save()} data-log="pack.save">{pending ? C.saving : C.save}</Button>
    </div>
  )
}
