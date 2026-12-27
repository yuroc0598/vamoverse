"use client"
import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Sheet } from '@/components/sheet'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { Button } from '@/components/ui/button'
import { epButton } from '@/components/emerald/styles'
import { send as apiSend } from '@/lib/client/actions'
import { sendInvites } from '@/api/sdk.gen'
import { INVITE_TO_SHEET_COPY as C, KIND_LABELS } from '@/lib/format'
import { runWhileLive } from '@/lib/surface-life'
import { cn } from '@/lib/utils'

export interface InviteTarget { key: string; title: string; detail: string; kind?: 'private' | 'group' | 'hitting' | 'camp' | 'tournament'; place?: string | null; priceText?: string | null; whenText?: string; target: { offeringId: string } | { eventId: string } }

export interface InvitePerson { playerId: string; firstName: string; payerFirstName: string }

export function joinInviteNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function InviteConfirmQuestion({ names, classTitle, whenLine, placePrice, paysLine, multi, busy, onConfirm, onBack }: {
  names: string; classTitle: string; whenLine: string | null; placePrice: string | null; paysLine: string; multi: boolean; busy: boolean; onConfirm: () => void; onBack: () => void
}) {
  const title = C.confirmTitle.replace('{names}', names).replace('{class}', classTitle)
  return (
    <div role="dialog" aria-modal="true" aria-label={title}>
      <h3 className="text-[17px] font-bold text-[#1D2124]">{title}</h3>
      {whenLine && <p className="mt-1 text-[14px] text-[#1D2124]">{whenLine}</p>}
      {placePrice && <p className={whenLine ? 'mt-0.5 text-[14px] text-[#61686B]' : 'mt-1 text-[14px] text-[#1D2124]'}>{placePrice}</p>}
      <p className="mt-0.5 text-[14px] text-[#61686B]">{paysLine}</p>
      <div className="mt-3 space-y-2">
        <button type="button" disabled={busy} onClick={onConfirm} data-log="chat.inviteConfirmSend" className={cn('flex h-12 w-full items-center justify-center rounded-[12px] bg-[#426D57] text-[15px] font-semibold text-white', busy && 'opacity-60')}>{multi ? C.sendInvites : C.sendInvite}</button>
        <button type="button" disabled={busy} onClick={onBack} className="flex h-12 w-full items-center justify-center rounded-[12px] border border-[#CCDCD3] bg-white text-[15px] font-semibold text-[#335746]">{C.back}</button>
      </div>
    </div>
  )
}

export function InviteToButton({ playerIds, people, targets, privateHref, privateTitle, className, tone = 'default', label = C.title }: { playerIds: string[]; people?: InvitePerson[]; targets: InviteTarget[]; privateHref?: string; privateTitle?: string; className?: string; tone?: 'default' | 'emerald'; label?: string }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const close = useCallback(() => { setOpen(false); setConfirming(false) }, [])
  const router = useRouter()
  const surface = useThreadSurface()
  const single = (people ?? playerIds).length === 1

  async function send() {
    const t = targets.find((x) => x.key === picked)
    if (!t) return
    setPending(true)
    await runWhileLive(surface.live, () => apiSend(sendInvites, { body: { playerIds, ...t.target } }), {
      onSuccess: (r) => {
        if (r.sent) toast.success(r.sent === 1 ? C.sentOne : C.sentMany.replace('{n}', String(r.sent)))
        for (const s of r.skipped) toast(C.skipped.replace('{name}', s.name).replace('{reason}', s.reason))
        setOpen(false)
        setConfirming(false)
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
      onSettled: () => setPending(false),
    })
  }

  const target = targets.find((x) => x.key === picked) ?? null
  const named = people && people.length > 0 ? people : null
  const names = named ? joinInviteNames(named.map((p) => p.firstName)) : ''
  const payers = named ? joinInviteNames([...new Set(named.map((p) => p.payerFirstName))]) : ''
  const price = target?.priceText ? (named && named.length > 1 ? C.confirmEach.replace('{price}', target.priceText) : target.priceText) : null
  const placePrice = target ? [target.place ?? null, price].filter(Boolean).join(' · ') || null : null

  return (
    <>
      {tone === 'emerald'
        ? <button type="button" className={cn(epButton({ surface: 'green', variant: 'secondary' }), 'min-h-9 px-3 text-sm', className)} onClick={() => { setPicked(null); setConfirming(false); setOpen(true) }} data-log="chat.inviteTo">{label}</button>
        : <Button variant="outline" size="sm" className={className} onClick={() => { setPicked(null); setConfirming(false); setOpen(true) }} data-log="chat.inviteTo">{label}</Button>}
      <Sheet title={label} open={open} onClose={close}>
        {targets.length || (privateHref && single) ? (
          confirming && target && named ? (
            <InviteConfirmQuestion names={names} classTitle={target.title} whenLine={target.whenText ?? target.detail} placePrice={placePrice}
              paysLine={C.confirmPays.replace('{name}', payers)} multi={named.length > 1} busy={pending} onConfirm={send} onBack={() => setConfirming(false)} />
          ) : (
            <div className="space-y-4">
              {privateHref && single && (
                <button type="button" onClick={() => { setOpen(false); router.push(privateHref) }}
                  className="flex min-h-14 w-full flex-col justify-center rounded-2xl border px-4 py-2 text-left hover:bg-gray-50">
                  <span className="text-sm font-medium">{privateTitle ?? KIND_LABELS.private}</span>
                  <span className="text-xs text-muted-foreground">{C.pickTime}</span>
                </button>
              )}
              {targets.length > 0 && (
              <ul className="divide-y overflow-hidden rounded-2xl border" role="radiogroup" aria-label={label}>
                {targets.map((t) => (
                  <li key={t.key}>
                    <button type="button" role="radio" aria-checked={picked === t.key} onClick={() => setPicked(t.key)}
                      className={cn('flex min-h-14 w-full flex-col justify-center px-4 py-2 text-left hover:bg-gray-50', picked === t.key && 'bg-clay-50')}>
                      <span className="text-sm font-medium">{t.title}</span>
                      <span className="text-xs text-muted-foreground">{t.detail}</span>
                    </button>
                  </li>
                ))}
              </ul>
              )}
              {targets.length > 0 && <Button className="w-full" disabled={!picked || pending} onClick={() => (named ? setConfirming(true) : send())} data-log="chat.inviteToSend">{pending ? C.sending : C.send}</Button>}
            </div>
          )
        ) : <p className="text-sm text-muted-foreground">{C.nothing}</p>}
      </Sheet>
    </>
  )
}
