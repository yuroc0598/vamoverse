"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { call } from '@/lib/client/api'
import { CONFIRM_COPY } from '@/lib/format'
import type { CommandName } from '@/server/commands/registry'
import type { TodoCard } from '@/server/modules/calendar/todo-list'

type Action = TodoCard['actions'][number]

function Card({ card }: { card: TodoCard }) {
  const router = useRouter()
  const [asking, setAsking] = useState<Action | null>(null)
  const [pending, setPending] = useState(false)

  async function run(action: Action) {
    if (action.path) return router.push(action.path)
    if (!action.command) return
    setPending(true)
    try {
      const result = await call(action.command as CommandName, (action.input ?? {}) as never) as { message?: unknown } | null
      toast.success(result && typeof result.message === 'string' ? result.message : CONFIRM_COPY.done)
      setAsking(null)
      router.refresh()
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }

  return (
    <li className="space-y-1 border-b bg-white px-3 py-2 text-[0.84rem] md:odd:border-r">
      <Link href={card.path} className="block hover:underline"><span className="font-[630] leading-snug">{card.text}</span>{card.detail && <span className="block text-xs text-muted-foreground">{card.detail}</span>}</Link>
      {asking?.confirm ? (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p>{asking.confirm.text}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending} onClick={() => run(asking)}>{asking.confirm.confirmLabel}</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setAsking(null)}>{CONFIRM_COPY.back}</Button>
          </div>
        </div>
      ) : card.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {card.actions.map((a) => (
            <Button key={a.key} size="sm" className="shadow-none" variant={a.style === 'primary' ? 'default' : 'outline'} disabled={pending}
              onClick={() => (a.confirm ? setAsking(a) : run(a))}>{a.label}</Button>
          ))}
        </div>
      )}
    </li>
  )
}

export function TodoStrip({ title, cards }: { title: string; cards: TodoCard[] }) {
  if (!cards.length) return null
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{title} ({cards.length})</h2>
      <ul className="grid border-t md:grid-cols-2">{cards.map((c) => <Card key={c.id} card={c} />)}</ul>
    </section>
  )
}
