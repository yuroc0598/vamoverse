"use client"
import { useState } from 'react'
import Link from 'next/link'
import { Check, ChevronRight } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { TodoActions } from '@/components/todo/todo-actions'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { chatTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Thread = CommandOutput<'todo.thread'>
type Item = Thread['open'][number]

const TODO_KIND_LABEL: Record<string, string> = {
  invite: 'Invite', invite_series: 'Invite', event_invite: 'Invite',
  pay: 'Payment', claim: 'Payment', claim_check: 'Payment',
  offer: 'Booking', move_ok: 'Booking', join_request: 'Booking', waiting: 'Booking',
  attendance: 'Attendance',
}
const todoKindLabel = (kind: string) => TODO_KIND_LABEL[kind] ?? 'Booking'

export function TodoCircle({ done }: { done: boolean }) {
  return (
    <span role="img" aria-label={done ? C.doneLabel : C.completesWithAction}
      className={cn(EP.todoCheck, 'mt-1', done && EP.todoCheckDone)}>
      {done ? <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={3} /> : null}
    </span>
  )
}

export function TodoRow({ item, timeZone }: { item: Item; timeZone: string }) {
  const done = item.state === 'done'
  const line = done ? item.outcome : item.pending ?? item.context
  return (
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="flex items-start gap-3 rounded-[15px] border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white p-3">
      <TodoCircle done={done} />
      <div className="min-w-0 flex-1">
        <div className={cn('flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide', EP.text.secondary)}>
          <span data-todo-kind={item.kind} className="text-emerald-pearl-emerald-green">{todoKindLabel(item.kind)}</span>
          <time dateTime={item.at} className="ml-auto whitespace-nowrap">{chatTime(item.at, timeZone)}</time>
        </div>
        <Link href={`/messages/todo/${encodeURIComponent(item.id)}`} aria-label={item.title} data-log="todo.open" className="block min-h-11 rounded-[8px] py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
          <strong title={item.title} className={cn('block truncate text-[15px] font-semibold leading-snug', EP.text.title)}>{item.title}</strong>
          <span title={line ?? ''} className={cn('block truncate text-[13px] leading-snug', EP.text.secondary)}>
            {line}
          </span>
        </Link>
        {done ? null : <TodoActions item={item} />}
      </div>
    </li>
  )
}

export function TodoThreadView({ thread, timeZone }: { thread: Thread; timeZone: string }) {
  const [doneOpen, setDoneOpen] = useState(false)
  return (
    <section aria-label={C.title} className="mx-auto w-full max-w-[660px]">
      <header className="flex items-center justify-between gap-2 border-b border-emerald-pearl-jade-mint/30 px-1 py-2">
        <h2 id="todo-thread-label" tabIndex={-1} className={cn('text-[15px] font-semibold', EP.text.title)}>
          {C.open} <span aria-live="polite" className={cn('ml-1 text-[13px] font-[650]', EP.text.secondary)}>{thread.count}</span>
        </h2>
      </header>
      {thread.open.length
        ? <ol className="grid list-none gap-[13px]">{thread.open.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} />)}</ol>
        : <p className={cn('px-1 py-6 text-[14px]', EP.text.secondary)}>{C.caughtUp}</p>}
      <section aria-label={C.done} className="border-t border-emerald-pearl-jade-mint/30">
        <button type="button" id="todo-done-toggle" aria-expanded={doneOpen} aria-controls="todo-done-list" onClick={() => setDoneOpen((v) => !v)}
          className={cn('flex min-h-11 w-full items-center justify-between px-1 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)}>
          <span>{C.done} ({thread.done.length})</span>
          <ChevronRight aria-hidden className={cn('h-4 w-4 transition-transform', doneOpen && 'rotate-90')} />
        </button>
        <div id="todo-done-list" hidden={!doneOpen}>
          {thread.done.length
            ? <ol className="grid list-none gap-[13px]">{thread.done.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} />)}</ol>
            : <p className={cn('px-1 py-4 text-[14px]', EP.text.secondary)}>{C.noneDone}</p>}
        </div>
      </section>
    </section>
  )
}
