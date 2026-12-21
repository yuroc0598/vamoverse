"use client"

import * as Dialog from '@radix-ui/react-dialog'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Avatar, initialsOf } from '@/components/avatar'
import { photoSrc } from '@/lib/photo-src'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { call } from '@/lib/client/api'
import { withFrom } from '@/lib/back'
import { cn } from '@/lib/utils'
import { compactLedgerLabel, ledgerActionIsPrimary, ledgerActionLabel, ledgerActionRequest, moneyMethodLabel, pendingAmountSpeech, type MoneyRowData } from './money-ledger-row-data'

type Action = MoneyRowData['actions'][number]
const primary = 'grid min-h-[52px] w-full grid-cols-[28px_minmax(0,1fr)_minmax(min(30%,76px),auto)] items-center gap-2.5 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green'

const MINUS = '\u2212'

function MoneyAvatar({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  if (!photoSrc(photoUrl)) return <Avatar name={name} photoUrl={photoUrl} size={28} />
  return (
    <span className="relative flex h-7 w-7 shrink-0">
      <span aria-hidden className="absolute inset-0 flex items-center justify-center rounded-full bg-emerald-pearl-pearl-white text-xs font-semibold text-emerald-pearl-readable">{initialsOf(name)}</span>
      <Avatar name={name} photoUrl={photoUrl} size={28} className="relative" />
    </span>
  )
}

function AmountText({ text }: { text: string }) {
  if (!text.startsWith(MINUS)) return <>{text}</>
  return (
    <>
      <span className="mr-[0.04em] inline-block min-w-[0.66em] text-center text-[1.25em] font-bold leading-none">{MINUS}</span>
      {text.slice(MINUS.length)}
    </>
  )
}

export function MoneyLedgerRowView({ row, isPending, reload, origin, focused = false }: { row: MoneyRowData; isPending: boolean; reload: () => Promise<void>; origin?: string; focused?: boolean }) {
  const inFlight = useRef(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const self = useRef<HTMLLIElement | null>(null)
  useEffect(() => { if (focused) self.current?.scrollIntoView({ block: 'center' }) }, [focused])
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState<Action | null>(null)
  const regTitle = row.kind === 'registration' && row.title ? row.title : null
  const detail = [row.dateText, row.method && moneyMethodLabel(row.method), compactLedgerLabel(row.label)].filter(Boolean).join(' · ')
  const offered = row.actions.filter((action) => ledgerActionLabel(action) && action.methods?.length !== 0)
  const copy = (
    <>
      <MoneyAvatar name={row.person} photoUrl={row.photoUrl} />
      <span className="min-w-0 py-1">
        <span className={cn('block text-sm font-semibold', regTitle ? 'break-words' : 'truncate', EP.text.title)}>{[row.person, regTitle ?? row.what].filter(Boolean).join(' · ')}</span>
        {detail && <span className={cn('mt-0.5 block truncate text-xs', EP.text.secondary)}>{detail}</span>}
        {isPending && row.remindedText && <span className={cn('block break-words text-xs font-semibold', EP.text.secondary)}>{row.remindedText}</span>}
      </span>
      <span className="justify-self-end text-right text-sm tabular-nums">
        {isPending && <span className="sr-only">{pendingAmountSpeech(row.amountText)}</span>}
        <span aria-hidden={isPending || undefined} className={cn('inline-block px-1.5 py-0.5 font-semibold leading-tight', isPending ? EP.pendingBlock : 'rounded-lg border border-transparent', EP.text.link)}><AmountText text={row.amountText} /></span>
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
    <li ref={self} data-ledger-ref={row.ref} aria-current={focused || undefined} className={cn(EP.row, 'relative py-1', focused && 'bg-emerald-pearl-pearl-white')}>
      {row.destination ? <Link href={origin ? withFrom(row.destination.path, origin) : row.destination.path} className={primary}>{copy}</Link> : <div className={primary}>{copy}</div>}
      {offered.length > 0 && (
        <div className="flex flex-wrap gap-x-2 pl-[38px]">
          {offered.map((action) => (
            <EpButton key={action.key} surface="sheet" variant={ledgerActionIsPrimary(action) ? 'primary' : 'secondary'} className="min-w-[44px] text-sm" disabled={busy} onClick={(event) => {
              if (action.confirm || action.methods) {
                opener.current = event.currentTarget
                setAsking(action)
              } else void run(action)
            }}>{ledgerActionLabel(action)}</EpButton>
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
