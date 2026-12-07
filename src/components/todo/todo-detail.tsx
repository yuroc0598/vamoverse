"use client"
import { Check } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { TodoActions } from '@/components/todo/todo-actions'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Item = CommandOutput<'todo.item'>

export function TodoDetail({ item }: { item: Item }) {
  const done = item.state === 'done'
  return (
    <section aria-label={C.detailsTitle} className="mx-auto w-full max-w-[660px] space-y-3 px-1 py-2">
      <h2 id="todo-detail-title" tabIndex={-1} className={cn('text-[19px] font-[750] leading-snug', EP.text.title)}>{item.title}</h2>
      <p className={cn('text-[15px] leading-relaxed', EP.text.title)}>{item.detail}</p>
      {done
        ? <p id="todo-result" tabIndex={-1} role="status" className={cn('flex items-center gap-2 text-[14px] font-semibold', EP.text.link)}><Check aria-hidden className="h-4 w-4" strokeWidth={3} />{C.resultPrefix}{item.outcome}</p>
        : item.pending ? <p id="todo-pending" tabIndex={-1} role="status" className={cn('text-[14px]', EP.text.secondary)}>{item.pending}</p> : null}
      {done ? null : <TodoActions item={item} />}
    </section>
  )
}
