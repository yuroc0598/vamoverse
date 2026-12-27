"use client"
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { send, useAction } from '@/lib/client/actions'
import { listLedger, messageAboutMoney, startThread } from '@/api/sdk.gen'
import { MoneyLedgerRowView } from '../../../money-ledger-row'
import type { MoneyRowData } from '../../../money-ledger-row-data'

import { detailRowFor, type BillMessageTarget } from '@/lib/payment-details'

type MessageTarget = BillMessageTarget

function DetailsMessageButton({ target, label }: { target: MessageTarget; label: string }) {
  const router = useRouter()
  const start = useAction(startThread)
  const about = useAction(messageAboutMoney)
  const pending = start.pending || about.pending
  return (
    <button
      type="button"
      disabled={pending}
      onClick={async () => {
        const result = 'messageRef' in target
          ? await about.run({ body: { messageRef: target.messageRef } })
          : await start.run({ body: target })
        if (result) router.push(`/messages/${result.threadId}`)
      }}
      className="relative h-9 min-h-0 rounded-full border-transparent bg-clay-50 px-4 text-[15px] font-semibold text-clay-700 after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-[''] disabled:opacity-50"
    >
      {label}
    </button>
  )
}

export function DetailsActions({ kind, billRef, timeZone, message, initial }: {
  kind: string; billRef: string; timeZone: string | null
  message: { target: MessageTarget; label: string } | null
  initial: MoneyRowData | null
}) {
  const [row, setRow] = useState<MoneyRowData | null>(initial)
  const router = useRouter()
  async function reload(): Promise<void> {
    try {
      const page = await send(listLedger, { query: { timezone: timeZone ?? undefined } })
      const refund = initial?.refund ? initial.id : null
      const found = detailRowFor([...page.pending, ...page.completed.flatMap((m) => m.rows)], kind, billRef, refund)
      setRow(found ? { ...found, at: found.at instanceof Date ? found.at.toISOString() : found.at } : null)
    } catch {
      setRow(null)
    }
    router.refresh()
  }
  return (
    <>
      {row && (
        <ul className="list-none p-0">
          <MoneyLedgerRowView
            row={row} isPending={row.state !== 'paid' && row.state !== 'refunded'} reload={reload} timeZone={timeZone ?? undefined} actionsOnly
            trailing={message ? <DetailsMessageButton target={message.target} label={message.label} /> : undefined}
          />
        </ul>
      )}
    </>
  )
}
