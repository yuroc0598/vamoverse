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
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className={cn(EP.row, 'flex items-start gap-3 py-2.5')}>
      <TodoCircle done={done} />
      <div className="min-w-0 flex-1">
        <Link href={`/messages/todo/${encodeURIComponent(item.id)}`} aria-label={item.title} data-log="todo.open" className="block min-h-11 rounded-[8px] py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
          <strong title={item.title} className={cn('block truncate text-[15px] font-semibold leading-snug', EP.text.title)}>{item.title}</strong>
          <span title={line ?? ''} className={cn('block truncate text-[13px] leading-snug', EP.text.secondary)}>
            {line}<span aria-hidden> · </span><time dateTime={item.at}>{chatTime(item.at, timeZone)}</time>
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
        ? <ol className="list-none">{thread.open.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} />)}</ol>
        : <p className={cn('px-1 py-6 text-[14px]', EP.text.secondary)}>{C.caughtUp}</p>}
      <section aria-label={C.done} className="border-t border-emerald-pearl-jade-mint/30">
        <button type="button" id="todo-done-toggle" aria-expanded={doneOpen} aria-controls="todo-done-list" onClick={() => setDoneOpen((v) => !v)}
          className={cn('flex min-h-11 w-full items-center justify-between px-1 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)}>
          <span>{C.done} ({thread.done.length})</span>
          <ChevronRight aria-hidden className={cn('h-4 w-4 transition-transform', doneOpen && 'rotate-90')} />
        </button>
        <div id="todo-done-list" hidden={!doneOpen}>
          {thread.done.length
            ? <ol className="list-none">{thread.done.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} />)}</ol>
            : <p className={cn('px-1 py-4 text-[14px]', EP.text.secondary)}>{C.noneDone}</p>}
        </div>
      </section>
    </section>
  )
}
