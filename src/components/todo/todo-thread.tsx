"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Check, ChevronRight, Clock } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { Avatar } from '@/components/avatar'
import { TodoActions } from '@/components/todo/todo-actions'
import { TodoAttendance } from '@/components/todo/todo-attendance'
import { MoveReasonIcon } from '@/components/chat/move-card'
import { CLASS_WAITLIST_COPY as W, CONFIRM_COPY, JOIN_REQUEST_COPY as J, TODO_WEB_COPY as C, formatMoney, formatTimeRange, joinAcceptNotice } from '@/lib/format'
import { withFrom } from '@/lib/back'
import { chatTime, todayIn } from '@/lib/time'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { moveConflictNotice, moveFirstName, isMoveCard, type MoveCard } from '@/lib/move-card'
import { joinNames, moveAnswerByLine, moveDateView, moveHeldByLine, movePayByLine, moveSameLine, moveTermsShort, trimStop } from '@/lib/move-card-view'
import { isAttendanceData, type AttendanceData } from '@/lib/attendance'
import { acceptJoinRequest, declineJoinRequest, takeBackRequest, waitlistJoinRequest } from '@/api/sdk.gen'
import { send } from '@/lib/client/actions'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { joinFirstName, joinOf, joinPayerName, performJoinAcceptOverLimit, performJoinButton, type JoinButtonKey, type JoinCard } from '@/lib/join-card'
import { JoinCardView } from '@/components/join-card'
import { lessonOf } from '@/lib/lesson-card'
import { LessonCardView } from '@/components/lesson-card'
import { groupTodoItems } from '@/lib/todo-groups'
import { cn } from '@/lib/utils'
import type { TodoItem, TodoThread } from '@/api/types.gen'

const TODO_KIND_LABEL: Record<string, string> = {
  invite: 'Invite', invite_series: 'Invite', event_invite: 'Invite',
  pay: 'Payment', claim: 'Payment', claim_check: 'Payment',
  offer: 'Booking', move_ok: 'Booking', join_request: 'Booking', waiting: 'Booking',
  attendance: 'Attendance',
}
const todoKindLabel = (kind: string) => TODO_KIND_LABEL[kind] ?? 'Booking'

const INVITE_KINDS = new Set(['invite', 'invite_series', 'event_invite'])
const PAY_KINDS = new Set(['pay'])

type TodoDay = { date: string; label: string; changed: boolean }

interface TodoExtras {
  group?: string | null
  dueAt?: string | Date | null
  dueSoon?: boolean | null
  dueKind?: string | null
  held?: boolean | null
  coachUsername?: string | null
  showUsername?: boolean | null
  titleMain?: string | null
  titleFor?: string | null
  rule?: string | null
  days?: TodoDay[] | null
  sessionKind?: string | null
  people?: { playerId: string; name: string }[] | null
  payee?: { name: string; photoUrl?: string | null } | null
  amount?: { text: string; cents?: number | null } | null
  reason?: { key: string; label: string } | null
  note?: string | null
  change?: unknown
  moveRequest?: unknown
  attendance?: unknown
  join?: unknown
  lessonRequest?: unknown
}

const extrasOf = (item: TodoItem): TodoExtras => item as unknown as TodoExtras

const coachLabel = (name: string, extras: TodoExtras): string =>
  extras.showUsername && extras.coachUsername ? `${name} · @${extras.coachUsername}` : name

const LEAF_FILL: Record<string, string> = { private: TYPE_FILL.lesson, lesson: TYPE_FILL.lesson, group: TYPE_FILL.group, hitting: TYPE_FILL.hitting, camp: TYPE_FILL.camp, tournament: TYPE_FILL.tournament }
const LEAF_TEXT: Record<string, string> = { private: TYPE_TEXT.lesson, lesson: TYPE_TEXT.lesson, group: TYPE_TEXT.group, hitting: TYPE_TEXT.hitting, camp: TYPE_TEXT.camp, tournament: TYPE_TEXT.tournament }

function leafLabel(days: readonly TodoDay[], timeZone: string, firstOnly = false): { top: string; bottom: string | null } {
  if (days.length === 0) return { top: '', bottom: null }
  const dayNum = (date: string): number => Number(date.slice(8, 10))
  if (days.length === 1 && days[0]!.date === todayIn(timeZone)) return { top: 'Today', bottom: String(dayNum(days[0]!.date)) }
  if (days.length === 1) {
    const [year, month, day] = days[0]!.date.split('-').map(Number)
    const at = new Date(Date.UTC(year!, month! - 1, day!))
    return {
      top: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(at),
      bottom: String(dayNum(days[0]!.date)),
    }
  }
  const [firstYear, firstMonth] = days[0]!.date.split('-').map(Number)
  const month = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short' }).format(new Date(Date.UTC(firstYear!, firstMonth! - 1, 1)))
  if (firstOnly) return { top: month, bottom: String(dayNum(days[0]!.date)) }
  const nums = days.map((d) => dayNum(d.date))
  const consecutive = nums.every((n) => Number.isInteger(n)) && nums.every((n, i) => i === 0 || n === (nums[i - 1] as number) + 1)
  if (consecutive) return { top: month, bottom: `${nums[0]}–${nums[nums.length - 1]}` }
  if (nums.length === 2) return { top: month, bottom: nums.join(', ') }
  return { top: month, bottom: `${nums[0]} +${nums.length - 1}` }
}

function dueOf(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : value
}

const textOf = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

export function cardZoneOf(item: TodoItem, change: MoveCard | null, timeZone: string): string {
  const dated = change?.dates.find((d) => textOf(d.timezone) != null)
  if (dated) return dated.timezone
  const invite = item.invite as Record<string, unknown> | null | undefined
  const fromInvite = invite != null && typeof invite === 'object' ? textOf(invite.timezone) : null
  if (fromInvite) return fromInvite
  const extras = item as unknown as Record<string, unknown>
  return textOf(extras.timeZone) ?? textOf(extras.timezone) ?? timeZone
}

export function todoLineLabel(item: TodoItem, change: MoveCard | null, timeZone: string, at: Date = new Date()): string {
  const extras = extrasOf(item)
  const names = (extras.people ?? []).map((p) => (change ? moveFirstName(p.name) : p.name))
  const head = extras.titleMain ? `${extras.titleMain}${extras.titleFor ? ` ${extras.titleFor}` : ''}` : names.length ? `${item.title} for ${joinNames(names)}` : item.title
  const parts = [head]
  if (change?.dates[0]) {
    const day = moveDateView(change.dates[0], change.state === 'ended')
    if (day.oldText) parts.push(`was ${day.dayText ? `${day.dayText} · ${day.oldText}` : day.oldText}`)
    if (day.newText) parts.push(`now ${day.dayText ? `${day.dayText} · ${day.newText}` : day.newText}`)
    if (day.placeChanged && day.newPlace) parts.push(`now ${day.newPlace}`)
  } else if (item.pending ?? item.context) {
    parts.push(item.pending ?? item.context)
  }
  if (!change && extras.amount?.text) parts.push(extras.amount.text)
  if (change) {
    const due = moveAnswerByLine(change.answerBy, timeZone, at, 'todo')
    if (due.urgent) parts.push(due.text)
    parts.push(`${change.askedByName}${change.reason ? `, ${change.reason.label}` : ''}${change.note ? `, ${trimStop(change.note)}` : ''}`)
    const terms = moveTermsShort(change, timeZone, at)
    if (item.kind === 'move_ok' && extras.rule && change.state !== 'open') parts.push(extras.rule)
    else if (terms) parts.push(terms)
  }
  return parts.join('. ')
}

type JoinChip = { text: string; tone: 'gray' | 'orange' }

function joinRowChips(card: JoinCard): JoinChip[] {
  const chips: JoinChip[] = []
  if (card.player.level) {
    if (card.player.levelNote && card.levelNeeds) chips.push({ text: J.levelNeedsChip.replace('{level}', card.player.level).replace('{needs}', card.levelNeeds), tone: 'orange' })
    else chips.push({ text: card.player.level, tone: card.player.levelNote ? 'orange' : 'gray' })
  }
  if (card.klass.spotsLeft <= 0) chips.push({ text: J.fullChip, tone: 'orange' })
  else if (card.klass.spotsLeft === 1) chips.push({ text: J.spotChipOne, tone: 'orange' })
  else chips.push({ text: J.spotsChip.replace('{n}', String(card.klass.spotsLeft)), tone: 'gray' })
  if (card.waitingCount > 0) chips.push({ text: J.waitingChip.replace('{n}', String(card.waitingCount)), tone: 'gray' })
  return chips
}

const CHIP_TONE: Record<JoinChip['tone'], string> = { gray: 'bg-[#EEF1F0] text-[#3C4448]', orange: 'bg-[#FBE9E2] text-[#8A3412]' }

function TodoJoinActions({ card }: { card: JoinCard }) {
  const router = useRouter()
  const [busy, setBusy] = useState<JoinButtonKey | null>(null)
  const [overLimit, setOverLimit] = useState(false)
  const open = card.state === 'open'
  const buttons = card.allowed.filter((a) => open && ['accept', 'add_to_waitlist', 'decline'].includes(a))
  if (!open || buttons.length === 0) return null

  const post = (key: JoinButtonKey, body: { version: string; allowOverLimit?: boolean }) => {
    const path = { requestId: card.requestId } as never
    if (key === 'accept') return send(acceptJoinRequest, { path, body })
    if (key === 'add_to_waitlist') return send(waitlistJoinRequest, { path, body: { version: body.version } })
    return send(declineJoinRequest, { path, body: { version: body.version } })
  }
  const run = async (key: JoinButtonKey) => {
    if (busy) return
    setBusy(key)
    try {
      const result = await performJoinButton(key, card, post)
      if (result.status === 'overLimit') {
        setOverLimit(true)
        return
      }
      if (key === 'accept') toast.success(joinAcceptNotice(card.player.name, joinPayerName(card.player), result.card.klass.priceCents))
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      router.refresh()
    } finally {
      setBusy(null)
    }
  }
  const confirmOverLimit = async () => {
    if (busy) return
    setBusy('accept')
    try {
      const next = await performJoinAcceptOverLimit(card, post)
      setOverLimit(false)
      toast.success(joinAcceptNotice(card.player.name, joinPayerName(card.player), next.klass.priceCents))
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(null)
    }
  }
  const first = joinFirstName(card.player.name)
  const count = card.overLimitWouldMake ?? card.klass.booked + 1
  const heldNote = card.klass.offeredHeld > 0
    ? (card.klass.offeredHeld === 1 ? J.offeredHeldNoteOne : J.offeredHeldNoteMany).replace('{n}', String(card.klass.offeredHeld))
    : null
  return (
    <>
      <div className={cn('flex gap-2', buttons.length < 3 && 'ml-[60px]')} data-todo-actions>
        {buttons.includes('accept') && card.acceptAllowed && (
          <button key="accept" type="button" disabled={busy !== null} onClick={() => void run('accept')} data-log="join.accept" data-todo-action="accept"
            className={cn('inline-flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full bg-[#426D57] px-1 text-[13px] font-semibold text-white', busy !== null && 'opacity-60')}>{J.accept}</button>
        )}
        {buttons.includes('add_to_waitlist') && (
          <button key="waitlist" type="button" disabled={busy !== null} onClick={() => void run('add_to_waitlist')} data-log="join.waitlist" data-todo-action="add_to_waitlist"
            className={cn('inline-flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full border border-[#CCDCD3] bg-white px-1 text-[13px] font-semibold text-[#1D2124]', busy !== null && 'opacity-60')}>{J.waitlist}</button>
        )}
        {buttons.includes('decline') && (
          <button key="decline" type="button" disabled={busy !== null} onClick={() => void run('decline')} data-log="join.decline" data-todo-action="decline"
            className={cn('inline-flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap px-1 text-[13px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{J.decline}</button>
        )}
      </div>
      <Sheet title={W.admitTitle.replace('{name}', first)} open={overLimit} onClose={() => { if (!busy) setOverLimit(false) }}>
        <div className="space-y-3">
          <p className={cn('text-[15px]', EP.text.title)}>
            {W.admitBodyFull.replace('{group}', card.klass.title).replace('{taken}', String(card.klass.booked)).replace('{capacity}', String(card.klass.capacity)).replace('{count}', String(count)).replace('{name}', first).replace('{price}', formatMoney(card.klass.priceCents))}
            {heldNote ? ` ${heldNote}` : ''}
          </p>
          <div className="flex gap-2">
            <EpButton surface="sheet" variant="secondary" disabled={busy !== null} data-log="join.overLimitBack" onClick={() => setOverLimit(false)} className="flex-1">{CONFIRM_COPY.back}</EpButton>
            <EpButton surface="sheet" variant="primary" disabled={busy !== null} aria-busy={busy === 'accept' || undefined} data-log="join.overLimitConfirm" onClick={() => void confirmOverLimit()} className="flex-1">{J.accept}</EpButton>
          </div>
        </div>
      </Sheet>
    </>
  )
}

function TodoJoinLine({ item, card, timeZone, divided }: { item: TodoItem; card: JoinCard; timeZone: string; divided: boolean }) {
  const extras = extrasOf(item)
  const days = extras.days ?? []
  const leaf = leafLabel(days, timeZone)
  const changed = days.some((d) => d.changed === true)
  const fill = changed ? 'bg-[#FFE9B0]' : (extras.sessionKind && LEAF_FILL[extras.sessionKind]) || 'bg-[#EEF1F0]'
  const ink = changed ? 'text-[#5A3A00]' : (extras.sessionKind && LEAF_TEXT[extras.sessionKind]) || 'text-[#1D2124]'
  const asker = card.askedBy?.name ?? card.player.name
  const forChild = card.askedBy != null && card.askedBy.name !== card.player.name
  const gray = forChild
    ? `${joinFirstName(card.player.name)} · ${card.klass.title} · ${formatTimeRange(card.klass.startsAt, card.klass.endsAt, timeZone)}`
    : `${card.klass.title} · ${formatTimeRange(card.klass.startsAt, card.klass.endsAt, timeZone)}`
  return (
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
      {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
      <Link href={withFrom(item.path, '/messages/todo')} aria-label={`${asker} ${J.wantsToJoin} ${card.klass.title}`} data-log="todo.open" className="flex min-h-11 items-start gap-3 rounded-[8px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
        {days.length > 0 && (
          <span aria-hidden className={cn('flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-[12px] px-1 text-center', fill, ink)}>
            <span className="text-[12px] font-semibold leading-tight">{leaf.top}</span>
            {leaf.bottom && <span className={cn('font-bold leading-tight', days.length > 1 ? 'whitespace-nowrap text-[14px]' : 'text-[20px]')}>{leaf.bottom}</span>}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-start gap-1.5 text-[16px] leading-snug text-[#1D2124]">
            <span className="mt-[1px] inline-flex shrink-0 align-[-4px]"><Avatar name={asker} photoUrl={forChild ? null : card.player.photoUrl} size={20} /></span>
            <span className="min-w-0"><strong className="font-bold">{asker}</strong>{` ${J.wantsToJoin}`}</span>
          </span>
          <span className={cn('mt-0.5 block text-[13px] leading-snug', EP.text.secondary)}>{gray}</span>
          <span className="mt-[7px] flex flex-wrap gap-[6px]">
            {joinRowChips(card).map((chip) => (
              <span key={chip.text} className={cn('inline-flex h-6 items-center rounded-[8px] px-[9px] text-[13px] font-medium', CHIP_TONE[chip.tone])}>{chip.text}</span>
            ))}
          </span>
        </span>
        <span className="shrink-0 text-[16px] font-semibold text-[#1D2124]">{formatMoney(card.klass.priceCents)}</span>
      </Link>
      <div className="mt-2">
        <TodoJoinActions card={card} />
      </div>
    </li>
  )
}

function TodoJoinReviewLine({ item, card, timeZone, divided }: { item: TodoItem; card: JoinCard; timeZone: string; divided: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const extras = extrasOf(item)
  const days = extras.days ?? []
  const leaf = leafLabel(days, timeZone)
  const changed = days.some((d) => d.changed === true)
  const fill = changed ? 'bg-[#FFE9B0]' : (extras.sessionKind && LEAF_FILL[extras.sessionKind]) || 'bg-[#EEF1F0]'
  const ink = changed ? 'text-[#5A3A00]' : (extras.sessionKind && LEAF_TEXT[extras.sessionKind]) || 'text-[#1D2124]'
  const gray = `${joinFirstName(card.coachName)} · ${formatTimeRange(card.klass.startsAt, card.klass.endsAt, timeZone)}`
  const primary = item.actions.find((a) => a.path) ?? null
  const takeBack = card.state === 'open' && card.allowed.includes('take_back')
  const runTakeBack = async () => {
    if (busy) return
    setBusy(true)
    try {
      await send(takeBackRequest, { path: { bookingId: card.requestId } as never, body: { version: card.version } })
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      router.refresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
      {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
      <Link href={withFrom(item.path, '/messages/todo')} aria-label={`${item.title} ${item.context}`} data-log="todo.open" className="flex min-h-11 items-start gap-3 rounded-[8px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
        {days.length > 0 && (
          <span aria-hidden className={cn('flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-[12px] px-1 text-center', fill, ink)}>
            <span className="text-[12px] font-semibold leading-tight">{leaf.top}</span>
            {leaf.bottom && <span className={cn('font-bold leading-tight', days.length > 1 ? 'whitespace-nowrap text-[14px]' : 'text-[20px]')}>{leaf.bottom}</span>}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-snug text-[#1D2124]"><strong className="font-bold">{item.title}</strong></span>
          <span className={cn('mt-0.5 block text-[13px] leading-snug', EP.text.secondary)}>{gray}</span>
          {item.context && <span className="mt-0.5 block text-[14px] font-semibold leading-snug text-[#1D2124]">{item.context}</span>}
        </span>
        {extras.amount?.text && <span className="shrink-0 text-[16px] font-semibold text-[#1D2124]">{extras.amount.text}</span>}
      </Link>
      {(primary || takeBack) && (
        <div className="mt-2 flex gap-2" data-todo-actions>
          {primary && (
            <Link key="review" href={withFrom(primary.path!, '/messages/todo')} data-log="join.review" data-todo-action={primary.key}
              className="inline-flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full border border-[#CCDCD3] bg-white px-1 text-[13px] font-semibold text-[#1D2124]">{primary.label}</Link>
          )}
          {takeBack && (
            <button key="takeback" type="button" disabled={busy} onClick={() => void runTakeBack()} data-log="join.takeBack" data-todo-action="take_back"
              className={cn('inline-flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap px-1 text-[13px] font-semibold text-[#A7202D]', busy && 'opacity-60')}>{J.takeBack}</button>
          )}
        </div>
      )}
    </li>
  )
}

export function TodoLine({ item, timeZone, now, divided = false, isCoach = false }: { item: TodoItem; timeZone: string; now: Date; divided?: boolean; isCoach?: boolean }) {  const extras = extrasOf(item)
  const embedded = isMoveCard(extras.moveRequest) ? extras.moveRequest : isMoveCard(extras.change) ? extras.change : null
  const [shown, setShown] = useState<MoveCard | null>(embedded)
  const [notice, setNotice] = useState<string | null>(null)
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setElapsed((e) => e + 30000), 30000)
    return () => clearInterval(id)
  }, [])
  const at = new Date(now.getTime() + elapsed)
  const zone = cardZoneOf(item, shown ?? embedded, timeZone)
  const names = (extras.people ?? []).map((p) => (embedded ? moveFirstName(p.name) : p.name))
  const days = extras.days ?? []
  const leaf = leafLabel(days, zone, embedded != null)
  const attendance: AttendanceData | null = isAttendanceData(extras.attendance) ? extras.attendance : null
  const join = joinOf(extras.join)
  if (join && item.kind === 'join_review') return <TodoJoinReviewLine item={item} card={join} timeZone={timeZone} divided={divided} />
  if (join) {
    if (isCoach && join.state === 'open') return <TodoJoinLine item={item} card={join} timeZone={timeZone} divided={divided} />
    return (
      <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
        {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
        <JoinCardView card={join} isCoach={isCoach} timeZone={timeZone} />
      </li>
    )
  }
  const lessonRequest = lessonOf(extras.lessonRequest)
  if (lessonRequest) {
    return (
      <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
        {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
        <LessonCardView card={lessonRequest} isCoach={isCoach} timeZone={timeZone} />
      </li>
    )
  }
  if (item.kind === 'attendance' && attendance) {
    return (
      <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
        {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
        <div className="flex min-h-11 items-start gap-3">
          {days.length > 0 && (
            <span aria-hidden className={cn('flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-[12px] px-1 text-center', (extras.sessionKind && LEAF_FILL[extras.sessionKind]) || 'bg-[#EEF1F0]', (extras.sessionKind && LEAF_TEXT[extras.sessionKind]) || 'text-[#1D2124]')}>
              <span className="text-[12px] font-semibold leading-tight">{leaf.top}</span>
              {leaf.bottom && <span className={cn('font-bold leading-tight', days.length > 1 ? 'whitespace-nowrap text-[14px]' : 'text-[20px]')}>{leaf.bottom}</span>}
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] leading-snug text-[#1D2124]"><strong className="font-bold">{item.title}</strong> Who came?</span>
            {(item.pending ?? item.context) && <span className={cn('block truncate text-[13px] leading-snug', EP.text.secondary)}>{item.pending ?? item.context}</span>}
          </span>
        </div>
        <div className={cn(days.length > 0 && 'ml-[60px]')}>
          <TodoAttendance item={item} attendance={attendance} />
        </div>
      </li>
    )
  }
  const day = shown?.dates[0] ? moveDateView(shown.dates[0], shown.state === 'ended') : null
  const dayChanged = shown ? (day ? !day.sameDay : false) : days.some((d) => d.changed === true)
  const fill = dayChanged ? 'bg-[#FFE9B0]' : (extras.sessionKind && LEAF_FILL[extras.sessionKind]) || 'bg-[#EEF1F0]'
  const ink = dayChanged ? 'text-[#5A3A00]' : (extras.sessionKind && LEAF_TEXT[extras.sessionKind]) || 'text-[#1D2124]'
  const due = shown
    ? moveAnswerByLine(shown.answerBy, zone, at, 'todo')
    : extras.dueAt && extras.dueKind === 'answer'
      ? moveAnswerByLine(dueOf(extras.dueAt), zone, at, 'todo')
      : extras.dueAt && extras.dueKind === 'pay'
        ? movePayByLine(dueOf(extras.dueAt), zone, at)
        : extras.dueAt && extras.dueKind === 'spot_held'
          ? moveHeldByLine(dueOf(extras.dueAt), zone, at, true)
          : extras.dueAt && extras.dueKind === 'held'
            ? moveHeldByLine(dueOf(extras.dueAt), zone, at, false)
            : extras.dueAt && INVITE_KINDS.has(item.kind)
              ? moveAnswerByLine(dueOf(extras.dueAt), zone, at, 'todo')
              : extras.dueAt && PAY_KINDS.has(item.kind)
                ? movePayByLine(dueOf(extras.dueAt), zone, at)
                : null
  const showDue = due && (shown ? due.urgent : true)
  const terms = shown && shown.state === 'open' && shown.allowed.some((a) => a === 'answer' || a === 'ok')
    ? moveTermsShort(shown, zone, at)
    : item.kind === 'move_ok' && shown && extras.rule ? extras.rule : null
  const sameLine = shown ? moveSameLine(shown.dates) : null
  const stayed = shown?.state === 'ended'
  return (
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="px-3 py-2.5">
      {divided && <div aria-hidden className="mb-2.5 ml-[60px] border-t border-[#E3EBE6]" />}
      <Link href={withFrom(item.path, '/messages/todo')} aria-label={todoLineLabel(item, shown, zone, at)} data-log="todo.open" className="flex min-h-11 items-start gap-3 rounded-[8px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
        {days.length > 0 && (
          <span aria-hidden className={cn('flex h-[50px] w-12 shrink-0 flex-col items-center justify-center rounded-[12px] px-1 text-center', fill, ink)}>
            <span className="text-[12px] font-semibold leading-tight">{leaf.top}</span>
            {leaf.bottom && <span className={cn('font-bold leading-tight', days.length > 1 && embedded == null ? 'whitespace-nowrap text-[14px]' : 'text-[20px]')}>{leaf.bottom}</span>}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-snug text-[#1D2124]"><strong className="font-bold">{extras.titleMain ?? item.title}</strong>{extras.titleMain ? (extras.titleFor ? ` ${extras.titleFor}` : '') : (names.length ? ` for ${joinNames(names)}` : '')}</span>
          {day && day.timeChanged && day.sameDay && day.oldText && day.newText && (
            <span className="mt-0.5 block text-[14px] leading-snug">
              <span className="text-[#1D2124] line-through decoration-[#A7202D] decoration-[1.5px]">{day.oldText}</span>
              {' '}
              {stayed && !day.cancelled
                ? <span className="font-bold text-[#1D2124]">{day.newText}</span>
                : stayed
                  ? <span className="text-[#1D2124]">{day.newText}</span>
                  : <span className="inline-block rounded-[8px] border border-[#EDC873] bg-[#FFF0CC] px-1.5 py-0.5 font-bold text-[#1D2124]">{day.newText}</span>}
            </span>
          )}
          {day && day.timeChanged && !day.sameDay && day.oldDayText && day.newDayText && day.plainTime && (
            <span className="mt-0.5 block text-[14px] leading-snug">
              <span className="text-[#1D2124] line-through decoration-[#A7202D] decoration-[1.5px]">{day.oldDayText}</span>
              {' '}
              {stayed && !day.cancelled
                ? <span className="font-bold text-[#1D2124]">{day.newDayText}</span>
                : stayed
                  ? <span className="text-[#1D2124]">{day.newDayText}</span>
                  : <span className="inline-block rounded-[8px] border border-[#EDC873] bg-[#FFF0CC] px-1.5 py-0.5 font-bold text-[#1D2124]">{day.newDayText}</span>}
              {' '}
              <span className="text-[#1D2124]">{day.plainTime}</span>
            </span>
          )}
          {day && !day.timeChanged && (
            <span className="mt-0.5 block text-[14px] leading-snug text-[#1D2124]">{day.plainText}</span>
          )}
          {sameLine && <span className="block text-[13px] leading-snug text-[#61686B]">{sameLine}</span>}
          {day && day.placeChanged && day.oldPlace && day.newPlace && (
            <span className="mt-0.5 block text-[14px] leading-snug">
              <span className="text-[#1D2124] line-through decoration-[#A7202D] decoration-[1.5px]">{day.oldPlace}</span>
              {' '}
              <span className="inline-block rounded-[8px] border border-[#EDC873] bg-[#FFF0CC] px-1.5 py-0.5 font-bold text-[#1D2124]">{day.newPlace}</span>
            </span>
          )}
          {!day && (item.pending ?? item.context) && <span className={cn('block text-[13px] leading-snug line-clamp-2', EP.text.secondary)}>{item.pending ?? item.context}</span>}
          {!shown && extras.payee && (
            <span className="mt-1 flex items-center gap-1.5 text-[14px] text-[#1D2124]">
              {extras.group !== 'confirm' && <span className="text-[#61686B]">to</span>}
              <Avatar name={extras.payee.name} photoUrl={extras.payee.photoUrl ?? null} size={20} />
              <span className="truncate">{extras.group === 'confirm' ? extras.payee.name : coachLabel(extras.payee.name, extras)}</span>
            </span>
          )}
          {showDue && due && (
            <span className={cn('mt-[7px] inline-flex h-6 items-center gap-1 rounded-[8px] px-[9px] text-[13px] font-medium', due.urgent ? 'bg-[#FBE9E2] text-[#8A3412]' : 'bg-[#EEF1F0] text-[#3C4448]')}>
              <Clock aria-hidden className="h-3.5 w-3.5" />
              {due.text}
            </span>
          )}
          {shown && (
            <span className="mt-1 block text-[14px] leading-snug text-[#1D2124]">
              <span className="mr-1.5 inline-flex align-[-4px]"><Avatar name={shown.askedByName} photoUrl={null} size={20} /></span>
              {moveFirstName(shown.askedByName)}{' '}
              {shown.reason && <MoveReasonIcon reasonKey={shown.reason.key} className="mr-1 inline h-3.5 w-3.5" />}
              {shown.reason && <strong>{shown.reason.label}</strong>}
              {shown.reason && shown.note ? <span>{' · '}{trimStop(shown.note)}</span> : null}
              {terms && <span className="text-[#61686B]">{' · '}{terms}</span>}
            </span>
          )}
        </span>
        {!shown && extras.amount?.text && <span className="shrink-0 text-[16px] font-semibold text-[#1D2124]">{extras.amount.text}</span>}
      </Link>
      {notice && <p role="alert" className="mt-2 rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
      <div className={cn(days.length > 0 && 'ml-[60px]')}>
        <TodoActions item={item} compact timeZone={timeZone} onConflict={shown ? (reason, current) => {
          setShown(current)
          setNotice(moveConflictNotice(reason, shown.dates.length, current.dates.length))
        } : undefined} />
      </div>
    </li>
  )
}

export function TodoCircle({ done }: { done: boolean }) {
  return (
    <span role="img" aria-label={done ? C.doneLabel : C.completesWithAction}
      className={cn(EP.todoCheck, 'mt-1', done && EP.todoCheckDone)}>
      {done ? <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={3} /> : null}
    </span>
  )
}

export function TodoRow({ item, timeZone, now }: { item: TodoItem; timeZone: string; now: Date }) {
  const done = item.state === 'done'
  const line = done ? item.outcome : item.pending ?? item.context
  return (
    <li id={`todo-${item.id}`} data-todo-row={item.id} data-state={item.state} className="flex min-w-0 items-start gap-3 rounded-[15px] border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pure-white p-3">
      <TodoCircle done={done} />
      <div className="min-w-0 flex-1">
        <div className={cn('flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide', EP.text.secondary)}>
          <span data-todo-kind={item.kind} className="text-emerald-pearl-emerald-green">{todoKindLabel(item.kind)}</span>
          <time dateTime={item.at.toISOString()} className="ml-auto whitespace-nowrap">{chatTime(item.at, timeZone, now)}</time>
        </div>
        <Link href={`/messages/todo/${encodeURIComponent(item.id)}`} aria-label={item.title} data-log="todo.open" className="block min-h-11 rounded-[8px] py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green">
          <strong title={item.title} className={cn('block truncate text-[15px] font-semibold leading-snug', EP.text.title)}>{item.title}</strong>
          <span title={line ?? ''} className={cn('block text-[13px] leading-snug line-clamp-2', EP.text.secondary)}>
            {line}
          </span>
        </Link>
        {done ? null : <TodoActions item={item} timeZone={timeZone} />}
      </div>
    </li>
  )
}

export function TodoThreadView({ thread, timeZone, now, isCoach = false }: { thread: TodoThread; timeZone: string; now: Date; isCoach?: boolean }) {
  const [doneOpen, setDoneOpen] = useState(false)
  const groups = groupTodoItems(thread.open.map((item) => {
    const extras = extrasOf(item)
    return { id: item.id, state: item.state, kind: item.kind, group: extras.group, dueSoon: extras.dueSoon, dueAt: extras.dueAt }
  }))
  const byId = new Map(thread.open.map((item) => [item.id, item]))
  const openCount = thread.open.length
  return (
    <section aria-label={C.title} className="mx-auto w-full max-w-[660px]">
      <p className={cn('px-1 py-1 text-[13px] font-medium', EP.text.secondary)}>
        {groups.length > 0 ? <span aria-live="polite">{openCount} open</span> : <><span aria-live="polite">{thread.count}</span> {C.open}</>}
      </p>
      {groups.length > 0 ? (
        <div className="mx-auto w-full max-w-[608px] space-y-5">
          {groups.map((group) => (
            <section key={group.key} aria-label={group.title} className="rounded-[16px] bg-white shadow-[0_1px_2px_rgba(29,33,36,0.06)]">
              <h3 className="px-3 pb-1 pt-3 text-[15px] font-semibold text-[#61686B]">{group.title}</h3>
              <ol className="block list-none">
                {group.items.map((entry, i) => {
                  const item = byId.get(entry.id)!
                  return <TodoLine key={item.id} item={item} timeZone={timeZone} now={now} divided={i > 0} isCoach={isCoach} />
                })}
              </ol>
            </section>
          ))}
        </div>
      ) : thread.open.length
        ? <ol className="grid list-none gap-[13px]">{thread.open.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} now={now} />)}</ol>
        : <p className={cn('px-1 py-6 text-[14px]', EP.text.secondary)}>{C.caughtUp}</p>}
      {thread.done.length > 0 && (
        <section aria-label={C.done} className="mt-5 rounded-[16px] bg-white shadow-[0_1px_2px_rgba(29,33,36,0.06)]">
          <button type="button" id="todo-done-toggle" aria-expanded={doneOpen} aria-controls="todo-done-list" onClick={() => setDoneOpen((v) => !v)}
            className={cn('flex min-h-11 w-full items-center justify-between px-3 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)}>
            <span>{C.done} ({thread.done.length})</span>
            <ChevronRight aria-hidden className={cn('h-4 w-4 transition-transform', doneOpen && 'rotate-90')} />
          </button>
          <div id="todo-done-list" hidden={!doneOpen}>
            <ol className="grid list-none gap-[13px] px-3 pb-3">{thread.done.map((item) => <TodoRow key={item.id} item={item} timeZone={timeZone} now={now} />)}</ol>
          </div>
        </section>
      )}
    </section>
  )
}
