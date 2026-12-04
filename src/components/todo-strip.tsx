"use client"
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { CONFIRM_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CONFIRMING_COMMANDS, confirmedLineOf, mergeRows, type Confirmed } from '@/lib/todo-confirm'
import type { CommandName } from '@/server/commands/registry'
import type { TodoCard } from '@/server/modules/calendar/todo-list'

type Action = TodoCard['actions'][number]

function Card({ card, onConfirmed }: { card: TodoCard; onConfirmed: (line: string, refocus: boolean) => void }) {
  const router = useRouter()
  const item = useRef<HTMLLIElement>(null)
  const inFlight = useRef(false)
  const [asking, setAsking] = useState<Action | null>(null)
  const [pending, setPending] = useState(false)

  async function run(action: Action) {
    if (action.path) return router.push(action.path)
    if (!action.command || inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      if (action.key === 'message' && action.command === 'messages.start') {
        const bookingId = action.input?.bookingId
        if (typeof bookingId !== 'string' || card.id !== `request:${bookingId}` || Object.keys(action.input ?? {}).length !== 1) return
        const { threadId } = await call('messages.start', { bookingId })
        if (item.current?.isConnected && threadId) router.push(`/messages/${encodeURIComponent(threadId)}`)
        return
      }
      const result = await call(action.command as CommandName, (action.input ?? {}) as never) as { message?: unknown } | null
      if (CONFIRMING_COMMANDS.has(action.command)) {
        const line = confirmedLineOf(result)
        if (line) onConfirmed(line, Boolean(item.current && item.current.contains(document.activeElement)))
      } else toast.success(result && typeof result.message === 'string' ? result.message : CONFIRM_COPY.done)
      setAsking(null)
      router.refresh()
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Something went wrong.')
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  const busy = pending || undefined
  return (
    <li ref={item} className={cn('relative space-y-1 border-b bg-white px-3 py-2 text-[0.84rem] min-[1150px]:odd:border-r', card.person && 'pl-10')}>
      {card.person && <Avatar name={card.person.name} photoUrl={card.person.photoUrl} size={20} className="absolute left-3 top-3 text-[8px]" />}
      <Link href={card.path} className="block hover:underline"><span className="font-[630] leading-snug">{card.text}</span>{card.detail && <span className="block text-xs text-muted-foreground">{card.detail}</span>}</Link>
      {asking?.confirm ? (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p>{asking.confirm.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" aria-disabled={busy} className="aria-disabled:opacity-50" onClick={() => run(asking)}>{asking.confirm.confirmLabel}</Button>
            <Button size="sm" variant="outline" aria-disabled={busy} className="aria-disabled:opacity-50" onClick={() => { if (!pending) setAsking(null) }}>{CONFIRM_COPY.back}</Button>
          </div>
        </div>
      ) : card.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {card.actions.map((a) => (
            <Button key={a.key} size="sm" className={cn('shadow-none aria-disabled:opacity-50 md:h-11', a.style === 'primary' ? 'bg-gray-900 text-white hover:bg-gray-800' : 'border-clay-500 bg-white text-clay-700 hover:bg-clay-50')} variant={a.style === 'primary' ? 'default' : 'outline'} aria-disabled={busy}
              onClick={() => (a.confirm ? setAsking(a) : run(a))}>{a.label}</Button>
          ))}
        </div>
      )}
    </li>
  )
}

export function ConfirmedRow({ confirmed }: { confirmed: Confirmed }) {
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => { if (confirmed.refocus) link.current?.focus() }, [confirmed.refocus])
  return (
    <li className="space-y-1 border-b bg-white px-3 py-2 text-[0.84rem] min-[1150px]:odd:border-r" data-confirmed="true">
      <Link ref={link} href={confirmed.href} className="block hover:underline"><span className="font-[630] leading-snug">{confirmed.line}</span></Link>
    </li>
  )
}

export function TodoStrip({ title, cards }: { title: string; cards: TodoCard[] }) {
  const [confirmed, setConfirmed] = useState<Record<string, Confirmed>>({})
  const [announce, setAnnounce] = useState('')
  const rows = mergeRows(cards, confirmed)
  const open = rows.filter((row) => row.kind === 'card').length
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">{announce}</div>
      {rows.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{open > 0 ? `${title} (${open})` : title}</h2>
          <ul className="grid border-t min-[1150px]:grid-cols-2">
            {rows.map((row) => row.kind === 'confirmed'
              ? <ConfirmedRow key={row.id} confirmed={row.confirmed} />
              : <Card key={row.card.id} card={row.card} onConfirmed={(line, refocus) => {
                setConfirmed((now) => ({ ...now, [row.card.id]: { line, href: row.card.path, index: rows.indexOf(row), refocus } }))
                setAnnounce(line)
              }} />)}
          </ul>
        </section>
      )}
    </>
  )
}
