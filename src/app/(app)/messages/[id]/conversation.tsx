"use client"
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { epButton } from '@/components/emerald/styles'
import { MentionText } from '@/components/chat/mention-text'
import { usePins } from '@/components/chat/pins-context'
import { Sheet } from '@/components/sheet'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { listMessages, listThreadMembers, pinMessage, sendMessage, startThread, unpinMessage } from '@/api/sdk.gen'
import { GROUP_DETAILS_COPY as PIN_COPY, MESSAGE_COPY, THREAD_COPY as C } from '@/lib/format'
import { pinnable } from '@/lib/group-pins'
import { activeMention, editBindings, insertMention, matchMembers, mentionPayload, MENTION_MAX, type Binding, type DraftEdit, type Mentionable } from '@/lib/mentions'
import { civilDay, messageTime } from '@/lib/message-time'
import { addDays, todayIn } from '@/lib/time'
import { groupUpdates, runSummary, type Entry } from '@/lib/update-runs'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { runWhileLive } from '@/lib/surface-life'
import { isSessionChanged, startThreadPolling, type ThreadPollHandle } from '@/lib/thread-poll'
import { cn } from '@/lib/utils'
import { moneyFocusHref } from '@/lib/money-focus'
import { InviteCard, type InviteCardData, type InviteState } from '@/components/chat/invite-card'
import { ChatTray, ContactCard, LocationCard, TrayPlusButton, type SentMessage, type TrayPerson } from '@/components/chat/composer-tray'
import type { InviteTarget } from '@/components/chat/invite-to'

export interface CardLocation { lat: number; lng: number; label?: string | null; address?: string | null }
export interface CardContact { playerId?: string | null; providerId?: string | null; name?: string | null; roleLine?: string | null; viewHref?: string | null }
export interface Item { id: string; kind: 'text' | 'system' | 'location' | 'contact'; senderName: string; senderPhotoUrl: string | null; body: string; createdAt: string; mine: boolean; fromCoach: boolean; senderShownAs: unknown; senderProfile: unknown; updateAction?: { label: string; path: string | null } | null; update?: { kind: string; title: string; bookingId: string | null; registrationId: string | null; inviteState?: InviteState | null; card?: InviteCardData | null; inviteKind?: string | null } | null; location?: CardLocation | null; contact?: CardContact | null; mentionSpans?: unknown; isAnnouncement?: true }

const INVITE_TONE: Record<string, { label: string; fill: string; ink: string }> = {
  private: { label: 'Private', fill: '#E7F0FB', ink: '#1F5FA8' },
  group: { label: 'Group', fill: '#F0EAFA', ink: '#6B3FA0' },
  hitting: { label: 'Paid hitting', fill: '#FBF1DA', ink: '#8A5A00' },
  camp: { label: 'Camp', fill: '#DFF3F2', ink: '#0B6E73' },
  tournament: { label: 'Tournament', fill: '#F7E8F6', ink: '#93348F' },
}

const POLL_MS = 5000
const toItem = (m: Omit<Item, 'createdAt' | 'updateAction'> & { createdAt: Date | string; update?: { kind: string; title: string; bookingId: string | null; registrationId: string | null; inviteState?: InviteState | null; card?: InviteCardData | null; inviteKind?: string | null; action: { label: string; path: string | null } | null } | null }): Item => ({
  id: m.id, kind: m.kind, senderName: m.senderName, senderPhotoUrl: m.senderPhotoUrl, body: m.body, createdAt: new Date(m.createdAt).toISOString(), mine: m.mine, fromCoach: m.fromCoach,
  senderShownAs: m.senderShownAs, senderProfile: m.senderProfile, updateAction: m.update?.action ?? null, update: m.update ? { kind: m.update.kind, title: m.update.title, bookingId: m.update.bookingId, registrationId: m.update.registrationId, inviteState: m.update.inviteState ?? null, card: m.update.card ?? null, inviteKind: m.update.inviteKind ?? null } : null, location: m.location ?? null, contact: m.contact ?? null, mentionSpans: m.mentionSpans, ...(m.isAnnouncement ? { isAnnouncement: true as const } : {}),
})

export function Conversation({ threadId, chatBoundary, initial, initialDraft = '', group, cantSend, replyPrivately, jump = null, zone = 'UTC', coachView = false, canInvite = false, people = [], targets = [] }: {
  zone?: string; jump?: { anchorId: string } | null; threadId: string; chatBoundary: string | null; initial: Item[]; initialDraft?: string; group: boolean; cantSend: string | null; replyPrivately: { providerId: string; coach: string } | null; coachView?: boolean; canInvite?: boolean; people?: TrayPerson[]; targets?: InviteTarget[]
}) {
  const router = useRouter()
  const [messages, setMessages] = useState(initial)
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(new Set())
  const [draft, setDraft] = useState(initialDraft)
  const [bindings, setBindings] = useState<Binding[]>([])
  const [caret, setCaret] = useState<number | null>(null)
  const [composing, setComposing] = useState(false)
  const [pick, setPick] = useState(0)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [mentionInvalid, setMentionInvalid] = useState(false)
  const [unverified, setUnverified] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const pendingEdit = useRef<DraftEdit | null>(null)
  const sendingNow = useRef(false)
  const [denied, setDenied] = useState(false)
  const [sending, setSending] = useState(false)
  const surface = useThreadSurface()
  const pins = usePins()
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [traySignal, setTraySignal] = useState(0)
  const [trayClose, setTrayClose] = useState(0)
  const focusComposer = () => {
    setTrayClose((n) => n + 1)
    requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: 'nearest' }))
  }
  const [pinning, setPinning] = useState(false)
  const hold = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const poll = useRef<ThreadPollHandle | null>(null)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handle = startThreadPolling({
      threadId,
      chatBoundary,
      intervalMs: POLL_MS,
      read: (id, boundary) => send(listMessages, { path: { threadId: id }, query: { limit: 200 }, headers: { 'X-Page-Session': boundary } }),
      isHidden: () => Boolean(jump) || document.hidden,
      onMessages: (latest) => setMessages(latest.map(toItem)),
      onDenied: () => {
        setMessages([])
        setDenied(true)
        router.refresh()
      },
      onSessionChanged: () => surface.invalidate(),
    })
    poll.current = handle
    return () => {
      handle.stop()
      if (poll.current === handle) poll.current = null
    }
  }, [threadId, chatBoundary, router, surface, jump])

  async function submit() {
    const payload = group ? mentionPayload(draft, bindings) : { body: draft.trim() }
    const handle = poll.current
    if (!payload.body || !handle || sendingNow.current || composing || (group && unverified)) return
    const current = () => poll.current === handle && handle.live()
    sendingNow.current = true
    setSending(true)
    try {
      const sent = await send(sendMessage, { path: { threadId }, body: payload, headers: { 'X-Page-Session': chatBoundary } })
      if (!current()) return
      setDraft('')
      setBindings([])
      setDismissed(null)
      setMentionInvalid(false)
      setMessages((list) => [...list, toItem(sent)])
    } catch (error) {
      if (isSessionChanged(error)) return handle.invalidate()
      if (!current()) return
      if (error instanceof ApiError && error.reason === 'mention_invalid') {
        setMentionInvalid(true)
        return
      }
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      sendingNow.current = false
      setSending(false)
    }
  }

  const placed = useRef(false)
  useEffect(() => {
    if (jump && !placed.current) {
      placed.current = true
      const anchor = document.querySelector<HTMLElement>(`[data-msg="${jump.anchorId}"]`)
      if (anchor) {
        anchor.focus({ preventScroll: true })
        anchor.scrollIntoView({ block: 'center' })
        return
      }
    }
    bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [messages.length, jump])

  useEffect(() => {
    const viewport = window.visualViewport
    const reveal = () => {
      if (document.activeElement === composer.current) bottom.current?.scrollIntoView({ block: 'nearest' })
    }
    viewport?.addEventListener('resize', reveal)
    return () => viewport?.removeEventListener('resize', reveal)
  }, [])

  const active = group && !composing && !unverified ? activeMention(draft, caret, bindings) : null
  const pickerOpen = Boolean(active && dismissed !== active.start && !sending && !denied && !cantSend && !replyPrivately)
  const rosterRequest = useMemo(() => pickerOpen ? { threadId, chatBoundary } : null, [pickerOpen, threadId, chatBoundary])
  const [loaded, setLoaded] = useState<{ request: typeof rosterRequest; members: Mentionable[] | null } | null>(null)
  const roster = loaded && loaded.request === rosterRequest ? loaded.members : undefined
  const matches = active && roster ? matchMembers(roster, active.query) : []
  const selected = Math.min(pick, matches.length - 1)
  const optionId = (i: number) => `mention-option-${i}`

  useEffect(() => {
    if (!rosterRequest) return
    const handle = poll.current
    if (!handle) return
    let pending = true
    const live = () => pending && poll.current === handle && handle.live()
    void send(listThreadMembers, { path: { threadId: rosterRequest.threadId }, query: { mentionPicker: true }, headers: { 'X-Page-Session': rosterRequest.chatBoundary } }).then(({ members }) => {
      if (live()) setLoaded({ request: rosterRequest, members: members.flatMap((m) => m.mention ? [{ ref: m.mention, label: m.label, photoUrl: m.photoUrl }] : []) })
    }, (error: unknown) => {
      if (!live()) return
      if (isSessionChanged(error)) handle.invalidate()
      else setLoaded({ request: rosterRequest, members: null })
    })
    return () => { pending = false }
  }, [rosterRequest])

  useEffect(() => {
    const field = composer.current
    if (!group || !field) return
    const before = (event: InputEvent) => {
      const edit = { text: field.value, start: field.selectionStart, end: field.selectionEnd, kind: event.inputType }
      pendingEdit.current = edit
      if (edit.start !== edit.end && event.data === edit.text.slice(edit.start, edit.end)) {
        setBindings((now) => editBindings(now, edit, edit.text) ?? now)
        if (edit.start === 0 && edit.end === edit.text.length && editBindings([], edit, edit.text)) setUnverified(false)
        setMentionInvalid(false)
      }
    }
    const after = () => {
      const edit = pendingEdit.current
      if (edit && field.value === edit.text && edit.start !== edit.end) {
        pendingEdit.current = null
        setBindings((now) => editBindings(now, edit, edit.text) ?? now)
        if (edit.start === 0 && edit.end === edit.text.length && editBindings([], edit, edit.text)) setUnverified(false)
        setMentionInvalid(false)
      }
    }
    field.addEventListener('beforeinput', before)
    field.addEventListener('input', after)
    return () => {
      field.removeEventListener('beforeinput', before)
      field.removeEventListener('input', after)
      pendingEdit.current = null
    }
  }, [group, denied, cantSend, replyPrivately])

  function choose(member: Mentionable) {
    const field = composer.current
    if (!active || !field || !poll.current?.live() || sendingNow.current || field.value !== draft || !pickerOpen) return
    if (new Set(bindings.map((b) => b.ref)).size >= MENTION_MAX && !bindings.some((b) => b.ref === member.ref)) {
      setMentionInvalid(true)
      return
    }
    const next = insertMention(draft, active, member, bindings)
    pendingEdit.current = null
    setDraft(next.text)
    setBindings(next.bindings)
    setCaret(next.caret)
    setPick(0)
    setDismissed(null)
    setMentionInvalid(false)
    requestAnimationFrame(() => {
      if (composer.current !== field || field.value !== next.text) return
      field.focus()
      field.setSelectionRange(next.caret, next.caret)
    })
  }

  const closeMenu = () => {
    const id = menuFor
    setMenuFor(null)
    if (id) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-cm="${id}"]`)?.focus())
  }

  async function togglePin(messageId: string) {
    const pinId = pins.pinIdFor(messageId)
    setPinning(true)
    try {
      const result = pinId ? await send(unpinMessage, { path: { threadId, pinId }, headers: { 'X-Page-Session': chatBoundary } }) : await send(pinMessage, { path: { threadId }, body: { messageId }, headers: { 'X-Page-Session': chatBoundary } })
      pins.apply(result.pins)
      toast.success(pinId ? PIN_COPY.unpinnedDone : PIN_COPY.pinnedDone)
      closeMenu()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPinning(false)
    }
  }

  const releaseHold = () => {
    if (hold.current) clearTimeout(hold.current.timer)
    hold.current = null
  }
  const pinHandlers = (id: string) => ({
    'data-cm': id,
    tabIndex: 0,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); setMenuFor(id) },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setMenuFor(id) }
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return
      releaseHold()
      hold.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { hold.current = null; setMenuFor(id) }, 500) }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 8) releaseHold()
    },
    onPointerUp: releaseHold,
    onPointerCancel: releaseHold,
  })

  async function replyToCoach() {
    if (!replyPrivately) return
    await runWhileLive(surface.live, () => send(startThread, { body: { providerId: replyPrivately.providerId }, headers: { 'X-Page-Session': chatBoundary } }), {
      onSuccess: ({ threadId: direct }) => router.push(`/messages/${direct}`),
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
    })
  }

  const entries = group ? messages.map((item): Entry<Item> => ({ type: 'row', item })) : groupUpdates(messages, zone, { older: jump !== null || messages.length >= 200, newer: jump !== null })
  const entryDay = (entry: Entry<Item>): string => entry.type === 'run' ? entry.day : civilDay(entry.item.createdAt, zone)
  const todayCivil = todayIn(zone)
  const dayHeading = (day: string): string =>
    day === todayCivil ? 'Today'
      : day === addDays(todayCivil, -1) ? 'Yesterday'
        : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00Z`))
  const inviteCardOf = (m: Item) => {
    const u = m.update
    if (m.kind !== 'system' || !u) return null
    const lesson = u.kind === 'invite' && u.inviteState != null && u.bookingId
    const move = u.kind === 'booking_moved' && u.bookingId
    const invite = u.kind === 'invite'
    if (!lesson && (group || (!move && !invite))) return null
    const path = m.updateAction?.path ?? (move && m.updateAction ? `/b/${encodeURIComponent(move)}` : null)
    const time = <time dateTime={m.createdAt} className="mt-1 block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
    const tone = !group && invite && u.inviteKind ? INVITE_TONE[u.inviteKind] ?? null : null
    const card = lesson ? (
      <InviteCard body={m.body} inviteState={u.inviteState ?? null} coachView={coachView} card={u.card ?? null} bookingId={lesson} viewPath={path} tone={tone} />
    ) : (
      <div className="text-left text-[12.5px] text-emerald-pearl-text-on-white">
        <p>{m.body}</p>
        {path && <Link href={path} data-log="chat.updateAction" className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction?.path ? m.updateAction.label : 'View booking'}</Link>}
      </div>
    )
    if (group) return <li key={m.id} className="text-center text-emerald-pearl-text-on-white">{card}{time}</li>
    return (
      <li key={m.id} data-msg={m.id} className={cn('flex', coachView ? 'justify-end' : 'justify-start')}>
        <div className="w-[85%] min-w-0 max-w-sm">
          <div className="rounded-[14px] border border-[#E4E8E6] bg-emerald-pearl-pearl-white px-3 pb-2 pt-3 [overflow-wrap:anywhere]"
            style={tone ? { backgroundColor: tone.fill, borderColor: tone.ink + '42' } : undefined} data-invite-kind={u.inviteKind ?? undefined}>
            {tone && <span className="mb-1 inline-block rounded-full bg-white px-2 py-1 text-xs font-bold" style={{ color: tone.ink }}>{tone.label}</span>}
            {card}
          </div>
          {time}
        </div>
      </li>
    )
  }
  const cardOf = (m: Item) => {
    const loc = m.location
    const con = m.contact
    if (!loc && !con) return null
    return (
      <li key={m.id} data-msg={m.id} className={cn('flex', m.mine ? 'justify-end' : 'justify-start')}>
        <div className="w-[85%] max-w-80">
          {loc ? <LocationCard lat={loc.lat} lng={loc.lng} label={loc.label ?? null} address={loc.address ?? null} />
            : <ContactCard name={con?.name ?? 'Contact'} roleLine={con?.roleLine ?? null} viewHref={con?.viewHref ?? null} />}
          <time dateTime={m.createdAt} className={cn('mt-0.5 block text-xs text-emerald-pearl-readable', m.mine && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
        </div>
      </li>
    )
  }
  const rowOf = (m: Item) => (
  inviteCardOf(m) ?? cardOf(m) ?? (m.kind === 'system' && !group ? (
            <li key={m.id} className={cn('text-center text-emerald-pearl-text-on-white', m.updateAction ? 'text-[13px]' : 'text-xs')}>
              {m.body}
              <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
              {m.updateAction?.path && <Link href={moneyFocusHref(m.updateAction.path, m.update?.bookingId ?? null, m.update?.registrationId ?? null) ?? m.updateAction.path} data-log="chat.updateAction" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'mt-1 text-[13px]')}>{m.updateAction.label}</Link>}
            </li>
          ) : m.kind === 'system' ? (
            <li key={m.id} className="text-center text-xs text-emerald-pearl-readable">
              {m.body}
              {m.updateAction && <>{m.updateAction.path && <Link href={moneyFocusHref(m.updateAction.path, m.update?.bookingId ?? null, m.update?.registrationId ?? null) ?? m.updateAction.path} className="inline-flex min-h-11 items-center font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction.label}</Link>}</>}
              <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
            </li>
          ) : !group ? (
            <li key={m.id} data-msg={m.id} className={cn('flex items-start gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', jump && m.id === jump.anchorId && 'outline outline-2 outline-emerald-pearl-emerald-green', m.mine && 'flex-row-reverse')}>
              <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />
              <span className={cn('flex min-w-0 max-w-[78%] flex-col', m.mine ? 'items-end' : 'items-start')}>
                <span className={cn('whitespace-pre-wrap rounded-[18px] px-3 py-2 text-[15px]', m.mine ? 'bg-emerald-pearl-emerald-green text-white' : 'border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white')}>
                  {!m.mine && <small className="mb-0.5 block text-[11px] font-semibold text-emerald-pearl-readable" data-log="chat.author">{m.senderName}</small>}
                  <MentionText text={m.body} spans={m.mentionSpans} mine={m.mine} />
                </span>
                <time dateTime={m.createdAt} className="mt-0.5 text-xs text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
              </span>
            </li>
          ) : (
            <li key={m.id} data-msg={m.id} className={cn('flex gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', jump && m.id === jump.anchorId && 'outline outline-2 outline-emerald-pearl-emerald-green', m.mine ? 'items-start justify-end' : 'items-end justify-start')} {...(pinnable(pins.canPin, m.kind, group) ? pinHandlers(m.id) : jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
              {group && !m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}
              <span className={cn('flex max-w-[80%] flex-col', m.mine ? 'items-end' : 'items-start')}>
                {group && !m.mine && <span className="text-xs text-emerald-pearl-readable">{m.senderName}</span>}
                <span className={cn('whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm', m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]' : m.mine ? 'bg-emerald-pearl-emerald-green text-white' : 'bg-emerald-pearl-pearl-white text-emerald-pearl-text-on-white')}>{m.isAnnouncement && <small className="mb-[5px] flex items-center gap-[5px] border-b border-[#ebcfa7] pb-1 text-[11px] font-[750] text-[#713f12]" data-announcement><span aria-hidden="true">📌</span> {PIN_COPY.announcementLabel}</small>}<MentionText text={m.body} spans={m.mentionSpans} mine={m.mine && !m.isAnnouncement} /></span>
                <time dateTime={m.createdAt} className="mt-0.5 text-xs text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
              </span>
              {m.mine && <span aria-hidden="true" data-own-portrait><Avatar name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} /></span>}
            </li>
          )
  ))

  if (denied) return null
  return (
    <>
      <ol className="flex-1 space-y-3 overflow-y-auto px-1 py-3" aria-live="polite">
        {messages.length === 0 && <li className="text-center text-sm text-emerald-pearl-readable">{C.noMessages}</li>}
        {entries.map((entry, i) => {
          const day = entryDay(entry)
          const head = i === 0 || entryDay(entries[i - 1]!) !== day
          const node = entry.type === 'run' ? (
          <li key={entry.key} className="flex justify-center">
            <div className="w-full min-w-0">
              <button type="button" aria-expanded={openRuns.has(entry.key)} data-log="chat.updates" onClick={() => setOpenRuns((set) => { const next = new Set(set); if (next.has(entry.key)) next.delete(entry.key); else next.add(entry.key); return next })}
                className="mx-auto flex min-h-11 w-[92%] items-center justify-between gap-2 rounded-[10px] bg-emerald-pearl-pearl-white px-3 py-2 text-left text-[13px] text-emerald-pearl-text-on-white">
                <span className="min-w-0"><b className="text-emerald-pearl-text-on-white">{entry.items.length} updates</b> · {runSummary(entry.items.map((m) => m.update!.title))}</span>
                <span aria-hidden>{openRuns.has(entry.key) ? '−' : '›'}</span>
              </button>
              {openRuns.has(entry.key) && <ul className="mt-2 space-y-3">{entry.items.map((m) => rowOf(m))}</ul>}
            </div>
          </li>
        ) : rowOf(entry.item)
          return (<Fragment key={entry.type === 'run' ? entry.key : entry.item.id}>
            {head && <li aria-label={day} className="mx-auto my-[15px] w-max rounded-lg bg-[#f0f4f1] px-2.5 py-1 text-center text-xs font-semibold text-[#53645e]">{dayHeading(day)}</li>}
            {node}
          </Fragment>)
        })}
        <div ref={bottom} />
      </ol>
      <Sheet title={PIN_COPY.messageActions} open={menuFor !== null} onClose={closeMenu}>
        {menuFor && (
          <Button variant="outline" className="w-full" disabled={pinning} data-log="chat.pin.toggle" onClick={() => void togglePin(menuFor)}>
            {pins.pinIdFor(menuFor) ? PIN_COPY.unpin : PIN_COPY.pin}
          </Button>
        )}
      </Sheet>
      {replyPrivately ? (
        <div className="mt-3 space-y-2 pb-3 text-center">
          <p className="text-sm text-emerald-pearl-readable">{cantSend ?? MESSAGE_COPY.announcement.replace('{coach}', replyPrivately.coach)}</p>
          <Button variant="outline" onClick={replyToCoach} data-log="chat.replyPrivately">{C.replyPrivately}</Button>
        </div>
      ) : cantSend ? (
        <p className="mt-3 pb-3 text-center text-sm text-emerald-pearl-readable">{cantSend}</p>
      ) : (
      <>
        <form className="-mx-4 flex gap-2 border-t border-emerald-pearl-jade-mint/30 px-3 pb-2 pt-2 md:pb-3" onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}>
          <TrayPlusButton onClick={() => setTraySignal((n) => n + 1)} />
          <label htmlFor="composer" className="sr-only">{C.message}</label>
          {group && (pickerOpen || mentionInvalid || unverified) && (
            <div className="relative -mr-2 w-0">
              <div className="absolute bottom-full left-0 z-20 mb-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border bg-white shadow-[0_6px_20px_rgba(0,0,0,.16)]">
                {unverified ? <p role="alert" id="mention-refusal" className="px-4 py-3 text-sm">Replace the draft to remove unverified mentions.</p>
                  : mentionInvalid && <p role="alert" id="mention-refusal" className="px-4 py-3 text-sm">{MESSAGE_COPY.mentionInvalid}</p>}
                {pickerOpen && (roster === undefined ? <div className="h-11" aria-busy="true" /> : matches.length === 0
                  ? <p role="status" className="px-4 py-3 text-sm text-emerald-pearl-readable">No matching members.</p>
                  : (
                    <ul id="mention-list" role="listbox" aria-label="Members" className="max-h-56 overflow-y-auto py-1">
                      {matches.map((m, i) => (
                        <li key={m.ref} id={optionId(i)} role="option" aria-selected={i === selected}>
                          <button type="button" tabIndex={-1} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(m)}
                            className={cn('flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm', i === selected ? 'bg-emerald-pearl-pearl-white' : 'hover:bg-emerald-pearl-pearl-white')}>
                            <Avatar name={m.label} photoUrl={m.photoUrl} size={32} />
                            <span className="min-w-0 flex-1 truncate">{m.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ))}
              </div>
            </div>
          )}
          <textarea ref={composer} id="composer" rows={1} value={draft} placeholder={C.message} readOnly={group && sending}
            aria-describedby={mentionInvalid || unverified ? 'mention-refusal' : undefined}
            {...(pickerOpen && matches.length > 0 ? { 'aria-controls': 'mention-list', 'aria-autocomplete': 'list' as const, 'aria-activedescendant': optionId(selected) } : {})}
            onChange={(e) => {
              const field = e.currentTarget
              const next = field.value
              const edit = pendingEdit.current
              pendingEdit.current = null
              setDraft(next)
              if (group) {
                const verified = edit?.text === draft ? editBindings(bindings, edit, next) : null
                setBindings(verified ?? [])
                if (!next || (verified && edit?.start === 0 && edit.end === draft.length)) setUnverified(false)
                else if (!verified && bindings.length) setUnverified(true)
                setCaret(field.selectionStart === field.selectionEnd ? field.selectionStart : null)
                setPick(0)
                setDismissed(null)
                setMentionInvalid(false)
              }
            }}
            onClick={focusComposer}
            onFocus={(e) => { focusComposer(); if (group) setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null) }}
            onSelect={(e) => { if (group) setCaret(e.currentTarget.selectionStart === e.currentTarget.selectionEnd ? e.currentTarget.selectionStart : null) }}
            onBlur={() => { setCaret(null); pendingEdit.current = null }}
            onCompositionStart={() => { if (group) setComposing(true) }}
            onCompositionEnd={() => setComposing(false)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (pickerOpen && active && e.key === 'Escape') { e.preventDefault(); setDismissed(active.start); return }
              if (pickerOpen && matches.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  const index = (selected + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length
                  setPick(index)
                  document.getElementById(optionId(index))?.scrollIntoView({ block: 'nearest' })
                  return
                }
                if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); choose(matches[selected]); return }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit() }
            }}
            className="min-h-11 min-w-0 flex-1 resize-none rounded-[9px] border border-emerald-pearl-jade-mint bg-emerald-pearl-pure-white px-[14px] py-[9px] text-base text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-emerald-pearl-emerald-green" />
          <EpButton type="submit" onPointerDown={(e) => { if (document.activeElement === composer.current) e.preventDefault() }} surface="sheet" variant="primary" className="min-h-11 rounded-[8px] px-3 py-[7px] text-[13px]" disabled={sending || composing || unverified || !draft.trim()} data-log="chat.send">{C.send}</EpButton>
        </form>
        <ChatTray threadId={threadId} chatBoundary={chatBoundary} canInvite={canInvite} people={people} targets={targets} openSignal={traySignal} closeSignal={trayClose}
          onSent={(sent: SentMessage, card) => setMessages((list) => [...list, toItem({ ...sent, kind: 'text', senderShownAs: null, senderProfile: null, mentionSpans: undefined, location: card?.location ?? null, contact: card?.contact ?? null })])} />
      </>
      )}
    </>
  )
}
