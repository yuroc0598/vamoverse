import Link from 'next/link'
import { ListChecks } from 'lucide-react'
import { EpBadge } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'

type Pinned = CommandOutput<'todo.thread'>['pinned']

export function TodoPin({ pinned, timeZone }: { pinned: Pinned; timeZone: string }) {
  const count = pinned.count > 99 ? '99+' : String(pinned.count)
  return (
    <Link href="/messages/todo" id="todo-pin" data-log="chat.todo" className={cn(EP.row, 'flex min-h-[74px] items-center gap-3 px-1 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green')}>
      <span className="relative shrink-0">
        <span aria-hidden className="grid h-[48px] w-[48px] place-items-center rounded-[12px] bg-emerald-pearl-emerald-green text-white"><ListChecks className="h-6 w-6" /></span>
        {pinned.count > 0 ? <EpBadge className="absolute -right-1.5 -top-1.5"><span aria-label={C.openCount.replace('{n}', String(pinned.count))}>{count}</span></EpBadge> : null}
      </span>
      <span className="min-w-0 flex-1">
        <b className={cn('block truncate text-[15px] font-semibold', EP.text.title)}>{C.title}</b>
      </span>
    </Link>
  )
}
