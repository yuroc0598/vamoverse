"use client"
import { Check } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { TodoActions } from '@/components/todo/todo-actions'
import { TodoAttendance } from '@/components/todo/todo-attendance'
import { JoinCardView } from '@/components/join-card'
import { LessonCardView } from '@/components/lesson-card'
import { TODO_WEB_COPY as C } from '@/lib/format'
import { joinOf } from '@/lib/join-card'
import { lessonOf } from '@/lib/lesson-card'
import { isMoveCard } from '@/lib/move-card'
import { cardZoneOf } from '@/components/todo/todo-thread'
import { isAttendanceData } from '@/lib/attendance'
import { cn } from '@/lib/utils'
import type { TodoItem } from '@/api/types.gen'

export function TodoDetail({ item, timeZone = 'America/Los_Angeles', isCoach = false }: { item: TodoItem; timeZone?: string; isCoach?: boolean }) {
  const done = item.state === 'done'
  const extras = item as unknown as { attendance?: unknown; join?: unknown; lessonRequest?: unknown; change?: unknown }
  const zone = cardZoneOf(item, isMoveCard(extras.change) ? extras.change : null, timeZone)
  const attendance = isAttendanceData(extras.attendance) ? extras.attendance : null
  const join = joinOf(extras.join)
  if (join) {
    return (
      <section aria-label={C.detailsTitle} className="mx-auto w-full max-w-[660px] space-y-3 px-1 py-2">
        <JoinCardView card={join} isCoach={isCoach} timeZone={zone} />
      </section>
    )
  }
  const lessonRequest = lessonOf(extras.lessonRequest)
  if (lessonRequest) {
    return (
      <section aria-label={C.detailsTitle} className="mx-auto w-full max-w-[660px] space-y-3 px-1 py-2">
        <LessonCardView card={lessonRequest} isCoach={isCoach} timeZone={zone} />
      </section>
    )
  }
  if (join) {
    return (
      <section aria-label={C.detailsTitle} className="mx-auto w-full max-w-[660px] space-y-3 px-1 py-2">
        <JoinCardView card={join} isCoach={isCoach} timeZone={zone} />
      </section>
    )
  }
  return (
    <section aria-label={C.detailsTitle} className="mx-auto w-full max-w-[660px] space-y-3 px-1 py-2">
      <h2 id="todo-detail-title" tabIndex={-1} className={cn('text-[19px] font-[750] leading-snug', EP.text.title)}>{item.title}</h2>
      <p className={cn('text-[15px] leading-relaxed', EP.text.title)}>{item.detail}</p>
      {done
        ? <p id="todo-result" tabIndex={-1} role="status" className={cn('flex items-center gap-2 text-[14px] font-semibold', EP.text.link)}><Check aria-hidden className="h-4 w-4" strokeWidth={3} />{C.resultPrefix}{item.outcome}</p>
        : item.pending ? <p id="todo-pending" tabIndex={-1} role="status" className={cn('text-[14px]', EP.text.secondary)}>{item.pending}</p> : null}
      {attendance ? <TodoAttendance item={item} attendance={attendance} /> : done ? null : <TodoActions item={item} timeZone={timeZone} />}
    </section>
  )
}
