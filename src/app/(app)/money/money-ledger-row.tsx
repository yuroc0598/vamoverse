"use client"

import * as Dialog from '@radix-ui/react-dialog'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Avatar, initialsOf } from '@/components/avatar'
import { photoSrc } from '@/lib/photo-src'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { cn } from '@/lib/utils'
import { compactLedgerLabel, ledgerActionIsPrimary, ledgerActionLabel, ledgerActionRequest, moneyMethodLabel, pendingAmountSpeech, type MoneyRowData } from './money-ledger-row-data'

type Action = MoneyRowData['actions'][number]
const primaryAction = 'border-gray-900 bg-gray-900 text-white hover:bg-gray-800 active:bg-gray-800'
const secondaryAction = 'border-clay-500 bg-white text-clay-500 hover:bg-clay-50 active:bg-clay-50'
const primary = 'grid min-h-[52px] w-full grid-cols-[28px_minmax(0,1fr)_minmax(min(30%,76px),auto)] items-center gap-2.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-clay-700'

const MINUS = '\u2212'

function MoneyAvatar({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  if (!photoSrc(photoUrl)) return <Avatar name={name} photoUrl={photoUrl} size={28} />
  return (
    <span className="relative flex h-7 w-7 shrink-0">
      <span aria-hidden className="absolute inset-0 flex items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-muted-foreground">{initialsOf(name)}</span>
      <Avatar name={name} photoUrl={photoUrl} size={28} className="relative" />
    </span>
  )
}

function AmountText({ text }: { text: string }) {
  if (!text.startsWith(MINUS)) return <>{text}</>
  return (
    <>
      <span className="sr-only">{MINUS}</span>
      <span aria-hidden className="mr-[0.1em] inline-block h-[0.11em] w-[0.6em] -translate-y-[0.3em] rounded-[1px] bg-current" />
      {text.slice(MINUS.length)}
    </>
  )
}

export function MoneyLedgerRowView({ row, isPending, reload }: { row: MoneyRowData; isPending: boolean; reload: () => Promise<void> }) {
  const inFlight = useRef(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<Action | null>(null)
  const detail = [row.dateText, row.method && moneyMethodLabel(row.method), compactLedgerLabel(row.label)].filter(Boolean).join(' · ')
  const offered = row.actions.filter((action) => ledgerActionLabel(action) && action.methods?.length !== 0)
  const copy = (
    <>
      <MoneyAvatar name={row.person} photoUrl={row.photoUrl} />
      <span className="min-w-0 py-1">
        <span className="block truncate text-sm font-semibold">{[row.person, row.what].filter(Boolean).join(' · ')}</span>
        {detail && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{detail}</span>}
        {isPending && row.remindedText && <span className="block break-words text-xs font-semibold text-clay-700">{row.remindedText}</span>}
      </span>
      <span className="justify-self-end text-right text-sm tabular-nums">
        {isPending && <span className="sr-only">{pendingAmountSpeech(row.amountText)}</span>}
        <span aria-hidden={isPending || undefined} className={cn('inline-block rounded-[5px] border px-1.5 py-0.5 font-semibold leading-tight', isPending ? 'border-dashed border-gray-500 bg-gray-50' : 'border-transparent')}><AmountText text={row.amountText} /></span>
      </span>
    </>
  )

  async function run(action: Action, method?: string) {
    const request = ledgerActionRequest(action, method)
    if (!request || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      const result = await call(request.command, request.input as never) as { message?: string; checkoutUrl?: string | null } | null
      setAsking(null)
      if (result?.message) toast.success(result.message)
      if (result?.checkoutUrl && (action.key === 'pay' || action.key === 'checkout')) {
        window.location.assign(result.checkoutUrl)
        return
      }
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submitChoice(event: React.MouseEvent<HTMLButtonElement>) {
    if (asking) void run(asking, event.currentTarget.dataset.method)
  }

  return (
    <li className="relative py-1 after:pointer-events-none after:absolute after:bottom-0 after:left-[38px] after:right-0 after:h-px after:bg-gray-200 last:after:hidden">
      {row.destination ? <Link href={row.destination.path} className={cn(primary, 'hover:bg-gray-50')}>{copy}</Link> : <div className={primary}>{copy}</div>}
      {offered.length > 0 && (
        <div className="flex flex-wrap gap-x-2 pl-[38px]">
          {offered.map((action) => (
            <Button key={action.key} type="button" className={cn('min-h-11 min-w-[44px] shadow-none', ledgerActionIsPrimary(action) ? primaryAction : secondaryAction)} size="sm" variant="outline" disabled={busy} onClick={(event) => {
              if (action.confirm || action.methods) {
                opener.current = event.currentTarget
                setAsking(action)
              } else void run(action)
            }}>{ledgerActionLabel(action)}</Button>
          ))}
        </div>
      )}
      {asking && (
        <Dialog.Root open onOpenChange={(open) => { if (!open && !inFlight.current) setAsking(null) }}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 space-y-3 overflow-y-auto rounded-xl bg-white p-4 shadow-lg" onCloseAutoFocus={(event) => {
              event.preventDefault()
              opener.current?.focus()
            }}>
              <Dialog.Title className="font-semibold">{ledgerActionLabel(asking)}</Dialog.Title>
              <Dialog.Description className={asking.confirm ? 'text-sm' : 'sr-only'}>{asking.confirm || 'Choose a payment method.'}</Dialog.Description>
              <div className="flex flex-wrap gap-2">
                {asking.methods ? [...new Set(asking.methods)].map((method) => (
                  <Button key={method} type="button" className="min-h-11" variant={method === asking.defaultMethod ? 'default' : 'outline'} disabled={busy} data-method={method} onClick={submitChoice}>{moneyMethodLabel(method)}</Button>
                )) : <Button type="button" className="min-h-11" disabled={busy} onClick={submitChoice}>{ledgerActionLabel(asking)}</Button>}
                <Dialog.Close asChild><Button type="button" className="min-h-11" variant="outline" disabled={busy}>Cancel</Button></Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </li>
  )
}
