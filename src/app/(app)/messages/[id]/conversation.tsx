"use client"
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Avatar } from '@/components/avatar'
import { AvatarTap } from '@/components/chat/avatar-tap'
import { AnswerDot } from '@/components/chat/answer-dot'
import { FollowBanner } from '@/components/chat/follow-banner'
import { MessageEditor } from '@/components/chat/message-editor'
import { MessageMenu, QuoteLine, ReactionBadge, type MenuMessage } from '@/components/chat/message-menu'
import { QuotaNote } from '@/components/chat/quota-note'
import { Button } from '@/components/ui/button'
import { EpButton } from '@/components/emerald/controls'
import { epButton } from '@/components/emerald/styles'
import { MentionText } from '@/components/chat/mention-text'
import { Sheet } from '@/components/sheet'
import { broadcastChatTag, broadcastDeleteLine, broadcastEditExplainer, broadcastEditTitle, broadcastReachCount, broadcastUnreached, changedLine, firstNameOf } from '@/lib/broadcasts'
import { readDraft, saveDraft } from '@/lib/chat-drafts'
import { withFrom } from '@/lib/back'
import { usePins } from '@/components/chat/pins-context'
import { useThreadSurface } from '@/components/chat/thread-surface'
import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { deleteBroadcast, editBroadcast, editMessage, getBroadcast, listMessages, listThreadMembers, pinMessage, sendMessage, startThread, unblockThread, unpinMessage } from '@/api/sdk.gen'
import type { MessageCan } from '@/api/types.gen'
import { sendRefusalText, type DirectFollow } from '@/lib/chat-quota'
import { hasMenu } from '@/lib/message-actions'
import { CHAT_LABELS as L, GROUP_DETAILS_COPY as PIN_COPY, MESSAGE_COPY, PERSON_REPORT_COPY as R, THREAD_COPY as C, THREAD_INFO_COPY as I } from '@/lib/format'
import { pinnable } from '@/lib/group-pins'
import { activeMention, editBindings, insertMention, matchMembers, mentionPayload, MENTION_MAX, type Binding, type DraftEdit, type Mentionable } from '@/lib/mentions'
import { civilDay, messageTime } from '@/lib/message-time'
import { addDays, todayIn } from '@/lib/time'
import { groupUpdates, runSummary, type Entry } from '@/lib/update-runs'
import { resolveTap, tapPhoto } from '@/lib/photo-tap'
import { ask } from '@/lib/client/ask'
import { runWhileLive } from '@/lib/surface-life'
import { isSessionChanged, startThreadPolling, type ThreadPollHandle } from '@/lib/thread-poll'
import { cn } from '@/lib/utils'
import { moneyFocusHref } from '@/lib/money-focus'
import { InviteCard } from '@/components/chat/invite-card'
import { inviteOf } from '@/lib/invite-card'
import { cohostOf } from '@/lib/cohost-invite'
import { CohostCardView } from '@/components/chat/cohost-card'
import { laterInviteDrawsLine } from '@/lib/invite-card-view'
import { JoinCardView } from '@/components/join-card'
import { joinOf } from '@/lib/join-card'
import { LessonCardView } from '@/components/lesson-card'
import { lessonOf } from '@/lib/lesson-card'
import { MoveCardView } from '@/components/chat/move-card'
import { moveCantMakeItPath, moveDetailPath, moveOf, type MoveCard } from '@/lib/move-card'
import { ChatTray, ContactCard, LocationCard, TrayPlusButton, type SentMessage, type TrayPerson } from '@/components/chat/composer-tray'
import type { InviteTarget } from '@/components/chat/invite-to'
import { toItem, isAnswerable, type Item } from './to-item'
import { Bandage, Briefcase, CloudRain, Landmark, MoreHorizontal, Thermometer, X, type LucideIcon } from 'lucide-react'

const INVITE_TONE: Record<string, { label: string; fill: string; ink: string }> = {
  private: { label: 'Private', fill: '#E7F0FB', ink: '#1F5FA8' },
  group: { label: 'Group', fill: '#F0EAFA', ink: '#6B3FA0' },
  hitting: { label: 'Paid hitting', fill: '#FBF1DA', ink: '#8A5A00' },
  camp: { label: 'Camp', fill: '#DFF3F2', ink: '#0B6E73' },
  tournament: { label: 'Tournament', fill: '#F7E8F6', ink: '#93348F' },
}

const CANCEL_DETAIL_ICONS: [string, LucideIcon][] = [
  ['Court availability', Landmark],
  ['Weather', CloudRain],
  ['Sick', Thermometer],
  ['Injury', Bandage],
  ['Work or school', Briefcase],
  ['Other', MoreHorizontal],
]

export function cancelDetailIcon(detail: string): LucideIcon | null {
  return CANCEL_DETAIL_ICONS.find(([label]) => detail.startsWith(label))?.[1] ?? null
}

function UpdateDetailLine({ detail }: { detail: string }) {
  const found = CANCEL_DETAIL_ICONS.find(([label]) => detail.startsWith(label))?.[1] ?? null
  const Icon = found
  return (
    <p className="mt-1 flex items-center justify-center gap-1 text-[14px] text-[#61686B]">
      {Icon && <Icon className="h-4 w-4" aria-hidden />}
      {detail}
    </p>
  )
}

const POLL_MS = 5000

export function showsMoveCard(update: { kind: string }): boolean {
  return update.kind === 'change_request'
}

export function detailPathOf(item: Pick<Item, 'updateAction'>, change: MoveCard, isCoach: boolean, fromChat: string): string | null {
  if (item.updateAction?.path) return withFrom(item.updateAction.path, fromChat)
  const fallback = moveDetailPath(change, { isCoach })
  return fallback ? withFrom(fallback, fromChat) : null
}

export function cantMakeItPathOf(change: MoveCard, fromChat: string): string | null {
  const ids = change.players.filter((p) => p.allowed.includes('cant_make_it')).map((p) => p.playerId)
  return ids.length > 0 ? withFrom(moveCantMakeItPath(change, ids), fromChat) : null
}

export function runKeyForAnchor(entries: Entry<Item>[], anchorId: string, openRuns: ReadonlySet<string>): string | null {
  const run = entries.find((e) => e.type === 'run' && e.items.some((m) => m.id === anchorId) && !openRuns.has(e.key))
  return run && run.type === 'run' ? run.key : null
}

export function Conversation({ threadId, chatBoundary, initial, initialDraft = '', group, cantSend, replyPrivately, jump = null, zone = 'UTC', coachView = false, canInvite = false, people = [], targets = [], hitting = false, viewerName: _viewerName = '', peerName = null, follow = null, comingBooking = false, messagesLeft = null, peerUserId = null, placeholder = null, coachViewer = false, threadTitle = '', blocked = null, broadcastWord = 'All students', needsAction = false }: {
  zone?: string; jump?: { anchorId: string } | null; threadId: string; chatBoundary: string | null; initial: Item[]; initialDraft?: string; group: boolean; cantSend: string | null; replyPrivately: { providerId: string; coach: string } | null; coachView?: boolean; canInvite?: boolean; people?: TrayPerson[]; targets?: InviteTarget[]; hitting?: boolean; viewerName?: string; peerName?: string | null; follow?: DirectFollow | null; comingBooking?: boolean; messagesLeft?: number | null; peerUserId?: string | null; placeholder?: string | null; coachViewer?: boolean; threadTitle?: string; blocked?: { me: boolean; reported: boolean; peerFirst: string; peerFull: string; lessons: string } | null; broadcastWord?: string; needsAction?: boolean
}) {
  const router = useRouter()
  const [messages, setMessages] = useState(initial)
  const firstInviteMsg = useMemo(() => {
    const seen = new Set<string>()
    const first = new Set<string>()
    for (const m of messages) {
      const id = m.update ? inviteOf(m.update)?.inviteId : undefined
      if (id && !seen.has(id)) {
        seen.add(id)
        first.add(m.id)
      }
    }
    return first
  }, [messages])
  const firstJoinMsg = useMemo(() => {
    const seen = new Set<string>()
    const first = new Set<string>()
    for (const m of messages) {
      const id = m.update ? joinOf(m.update.join)?.requestId : undefined
      if (id && !seen.has(id)) {
        seen.add(id)
        first.add(m.id)
      }
    }
    return first
  }, [messages])
  const firstMoveMsg = useMemo(() => {
    const seen = new Set<string>()
    const first = new Set<string>()
    for (const m of messages) {
      const id = m.update ? moveOf(m.update)?.changeId : undefined
      if (id && !seen.has(id)) {
        seen.add(id)
        first.add(m.id)
      }
    }
    return first
  }, [messages])
  const [left, setLeft] = useState<number | null>(messagesLeft)
  useEffect(() => { setLeft(messagesLeft) }, [messagesLeft])
  const [openRuns, setOpenRuns] = useState<ReadonlySet<string>>(new Set())
  const [draft, setDraft] = useState(initialDraft || readDraft(threadId))
  useEffect(() => { saveDraft(threadId, draft) }, [threadId, draft])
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
  const [menuFor, setMenuFor] = useState<{ id: string; x: number; y: number } | null>(null)
  const [quoteOf, setQuoteOf] = useState<{ id: string; name: string; oneLine: string } | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [broadcastAsk, setBroadcastAsk] = useState<{ action: 'edit' | 'delete'; messageId: string; broadcastId: string; heads: number; single: string | null; body: string; stale: string[]; blocked: string[]; reach: number } | null>(null)
  const [broadcastInitial, setBroadcastInitial] = useState<{ messageId: string; body: string } | null>(null)
  const peerFirst = (peerName ?? '').trim().split(/\s+/)[0] ?? ''
  const fromChat = `/messages/${threadId}`
  const fromChatFor = (id: string) => `${fromChat}#msg-${id}`
  const [traySignal, setTraySignal] = useState(0)
  const [trayClose, setTrayClose] = useState(0)
  const focusComposer = () => {
    setTrayClose((n) => n + 1)
    requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: 'nearest' }))
  }
  const [_pinning, setPinning] = useState(false)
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

  const changeOwn = (change: (list: Item[]) => Item[]) => {
    poll.current?.outdate()
    setMessages(change)
  }

  async function submit() {
    const payload = group ? mentionPayload(draft, bindings) : { body: draft.trim() }
    if (quoteOf) (payload as { quoteOf?: string }).quoteOf = quoteOf.id
    const handle = poll.current
    if (!payload.body || !handle || sendingNow.current || composing || (group && unverified)) return
    const current = () => poll.current === handle && handle.live()
    sendingNow.current = true
    setSending(true)
    try {
      const sent = await send(sendMessage, { path: { threadId }, body: payload, headers: { 'X-Page-Session': chatBoundary } })
      if (!current()) return
      setDraft('')
      setQuoteOf(null)
      setBindings([])
      setDismissed(null)
      setMentionInvalid(false)
      sentOwn.current = true
      setLeft((n) => (n === null ? n : n - 1))
      changeOwn((list) => [...list, toItem(sent)])
    } catch (error) {
      if (isSessionChanged(error)) return handle.invalidate()
      if (!current()) return
      if (error instanceof ApiError && error.reason === 'mention_invalid') {
        setMentionInvalid(true)
        return
      }
      if (error instanceof ApiError && (error.reason === 'limit_reached' || error.reason === 'blocked_pair')) {
        toast.error(sendRefusalText(error.reason, peerFirst) ?? error.message)
        if (error.reason === 'limit_reached') setLeft(0)
        return
      }
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      sendingNow.current = false
      setSending(false)
    }
  }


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

  const openMenu = (id: string, x: number, y: number) => setMenuFor({ id, x, y })

  const closeMenu = () => {
    const id = menuFor?.id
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

  async function refreshMessages() {
    const latest = await send(listMessages, { path: { threadId }, query: { limit: 200 }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (latest) changeOwn(() => latest.messages.map(toItem))
  }

  async function saveEdit(messageId: string, text: string) {
    const found = messages.find((m) => m.id === messageId)
    if (found?.broadcast) { await saveBroadcastEdit(found.broadcast.id, text); return }
    try {
      await send(editMessage, { path: { threadId, messageId }, body: { body: text }, headers: { 'X-Page-Session': chatBoundary } })
      setEditingId(null)
      await refreshMessages()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  async function openBroadcastAsk(messageId: string, action: 'edit' | 'delete') {
    const found = messages.find((m) => m.id === messageId)
    const bid = found?.broadcast?.id
    if (!bid) return
    const detail = await send(getBroadcast, { path: { broadcastId: bid }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (!detail) { toast.error('Something went wrong.'); return }
    const heads = detail.deliveries.length
    const stale = detail.deliveries.filter((d) => d.state === 'sent' && !d.current).map((d) => firstNameOf(d.name))
    const blocked = broadcastUnreached(detail.deliveries)
    setBroadcastAsk({ action, messageId, broadcastId: bid, heads, single: heads === 1 ? detail.deliveries[0].name : null, body: detail.body, stale, blocked, reach: broadcastReachCount(detail.deliveries) })
  }

  function editAction(messageId: string) {
    const found = messages.find((m) => m.id === messageId)
    if (found?.broadcast) void openBroadcastAsk(messageId, 'edit')
    else setEditingId(messageId)
  }

  async function saveBroadcastEdit(broadcastId: string, text: string) {
    try {
      const result = await send(editBroadcast, { path: { broadcastId }, body: { body: text }, headers: { 'X-Page-Session': chatBoundary } })
      const updated = result.deliveries.filter((d) => d.updated)
      const single = updated.length === 1 ? (updated[0].name ?? null) : null
      toast.success(changedLine(result.changed, result.total, single))
      setEditingId(null)
      setBroadcastAsk(null)
      setBroadcastInitial(null)
      await refreshMessages()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  async function doBroadcastDelete(item: { messageId: string; broadcastId: string }) {
    try {
      await send(deleteBroadcast, { path: { broadcastId: item.broadcastId }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success('Message deleted.')
      setBroadcastAsk(null)
      await refreshMessages()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  function openQuote(messageId: string) {
    const anchor = document.querySelector<HTMLElement>(`[data-msg="${messageId}"]`)
    if (anchor) {
      anchor.focus({ preventScroll: true })
      anchor.scrollIntoView({ block: 'center' })
    }
  }

  const menuCanOf = (m: Item): MessageCan | null => {
    if (m.can) return hasMenu(m.can, m) ? m.can : null
    if (group && pinnable(pins.canPin, m.kind, group)) return { quote: false, react: false, edit: false, delete: false, pin: true, report: false }
    return null
  }

  const menuMessage: MenuMessage | null = (() => {
    if (!menuFor) return null
    const found = messages.find((m) => m.id === menuFor.id)
    if (!found) return null
    const can = menuCanOf(found)
    if (!can) return null
    const pinId = pins.pinIdFor(found.id)
    return { id: found.id, body: found.body, mine: found.mine, can: found.broadcast?.deleted ? { ...can, edit: false } : can, reactions: found.reactions ?? [], pinned: pinId !== null, pinId, broadcastId: found.broadcast?.id ?? null }
  })()

  function quoteMessage(messageId: string) {
    const found = messages.find((m) => m.id === messageId)
    if (!found) return
    setQuoteOf({ id: found.id, name: found.senderName, oneLine: found.body.split('\n')[0] ?? '' })
    requestAnimationFrame(() => composer.current?.focus())
  }

  const releaseHold = () => {
    if (hold.current) clearTimeout(hold.current.timer)
    hold.current = null
  }
  const pinHandlers = (id: string) => ({
    'data-cm': id,
    tabIndex: 0,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); openMenu(id, e.clientX, e.clientY) },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault()
        const rect = e.currentTarget.getBoundingClientRect()
        openMenu(id, rect.left + rect.width / 2, rect.bottom)
      }
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse') return
      releaseHold()
      hold.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { const h = hold.current; hold.current = null; if (h) openMenu(id, h.x, h.y) }, 500) }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (hold.current && Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 8) releaseHold()
    },
    onPointerUp: releaseHold,
    onPointerCancel: releaseHold,
  })

  async function replyToCoach() {
    if (!replyPrivately) return
    const about = threadTitle.trim() ? `?draft=${encodeURIComponent(`About ${threadTitle.trim()}: `)}` : ''
    await runWhileLive(surface.live, () => send(startThread, { body: { providerId: replyPrivately.providerId }, headers: { 'X-Page-Session': chatBoundary } }), {
      onSuccess: ({ threadId: direct }) => router.push(`/messages/${direct}${about}`),
      onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong.'),
    })
  }

  const blockedLine = blocked
    ? blocked.reported
      ? R.reportedLine.replace('{name}', blocked.peerFull)
      : blocked.me
        ? R.blockedMe.replace('{name}', blocked.peerFirst).replace('{lessons}', blocked.lessons)
        : R.blockedThem.replace('{name}', blocked.peerFirst).replace('{lessons}', blocked.lessons)
    : ''

  async function unblock() {
    if (!blocked || !peerName) return
    if (!(await ask(I.unblockConfirm, L.unblock, I.unblockTitle.replace('{name}', peerName)))) return
    try {
      await send(unblockThread, { path: { threadId }, headers: { 'X-Page-Session': chatBoundary } })
      toast.success(I.unblocked)
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  const entries = group ? messages.map((item): Entry<Item> => ({ type: 'row', item })) : groupUpdates(messages, zone, { older: jump !== null || messages.length >= 200, newer: jump !== null })
  const anchorId = jump?.anchorId ?? null
  const jumpedFor = useRef<string | null>(null)
  const sentOwn = useRef(false)
  const pendingRun = useRef<string | null>(null)
  const anchorRunKey = anchorId ? runKeyForAnchor(entries, anchorId, openRuns) : null
  useEffect(() => {
    if (sentOwn.current) {
      sentOwn.current = false
      bottom.current?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (anchorId && jumpedFor.current !== anchorId) {
      jumpedFor.current = anchorId
      if (anchorRunKey) return
      const anchor = document.querySelector<HTMLElement>(`[data-msg="${anchorId}"]`)
      if (anchor) {
        anchor.focus({ preventScroll: true })
        anchor.scrollIntoView({ block: 'center' })
        return
      }
    } else if (anchorId) {
      return
    }
    bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [messages.length, anchorId, anchorRunKey])
  useEffect(() => {
    if (anchorRunKey && anchorId) {
      pendingRun.current = anchorId
      setOpenRuns((set) => new Set(set).add(anchorRunKey))
    }
  }, [anchorRunKey, anchorId])
  useEffect(() => {
    if (!pendingRun.current) return
    const id = pendingRun.current
    pendingRun.current = null
    const anchor = document.querySelector<HTMLElement>(`[data-msg="${id}"]`)
    if (anchor) {
      anchor.focus({ preventScroll: true })
      anchor.scrollIntoView({ block: 'center' })
    }
  }, [openRuns])
  const hashJumped = useRef(false)
  useEffect(() => () => { hashJumped.current = false }, [])
  useEffect(() => {
    if (hashJumped.current || anchorId) return
    hashJumped.current = true
    const hash = window.location.hash
    if (!hash.startsWith('#msg-')) return
    const anchor = document.querySelector<HTMLElement>(`[data-msg="${CSS.escape(hash.slice(5))}"]`)
    if (anchor) {
      anchor.focus({ preventScroll: true })
      anchor.scrollIntoView({ block: 'center' })
    }
  }, [anchorId])
  const entryDay = (entry: Entry<Item>): string => entry.type === 'run' ? entry.day : civilDay(entry.item.createdAt, zone)
  const todayCivil = todayIn(zone)
  const dayHeading = (day: string): string =>
    day === todayCivil ? 'Today'
      : day === addDays(todayCivil, -1) ? 'Yesterday'
        : new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00Z`))
  const inviteCardOf = (m: Item) => {
    const u = m.update
    if (m.kind !== 'system' || !u) return null
    const change = moveOf(u)
    if (change && showsMoveCard(u)) {
      if (!firstMoveMsg.has(m.id)) {
        return (
          <li key={m.id} data-msg={m.id} className={cn('text-center text-xs text-emerald-pearl-readable', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
            {m.body}
            <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
          </li>
        )
      }
      const asked = (change.askedBy === 'coach') === coachView
      const time = <time dateTime={m.createdAt} className={cn('mt-1 block text-[11px] text-emerald-pearl-readable', asked && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
      return (
        <li key={m.id} data-msg={m.id} className={cn('flex', asked ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
          <div className="min-w-0">
            <MoveCardView card={change} isCoach={coachView} timeZone={zone} detailPath={detailPathOf(m, change, coachView, fromChatFor(m.id))} sheetPath={withFrom(`/moves/${change.changeId}/answers`, fromChat)} declinePath={null} cantMakeItPath={cantMakeItPathOf(change, fromChatFor(m.id))} group={group} peerName={peerName} peerUserId={peerUserId} onChanged={() => router.refresh()} />
            {time}
          </div>
        </li>
      )
    }
    const invite = inviteOf(u)
    if (invite) {
      if (!firstInviteMsg.has(m.id)) {
        if (!laterInviteDrawsLine(invite.state)) return null
        const linePath = m.updateAction?.path ? withFrom(m.updateAction.path, fromChatFor(m.id)) : null
        return (
          <li key={m.id} data-msg={m.id} className={cn('text-center text-xs text-emerald-pearl-readable', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
            {m.body}
            {linePath && <>{' · '}<Link href={linePath} data-log="chat.updateAction" className="font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction?.label ?? 'View invite'}</Link></>}
            <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
          </li>
        )
      }
      const time = <time dateTime={m.createdAt} className={cn('mt-1 block text-[11px] text-emerald-pearl-readable', coachView && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
      return (
        <li key={m.id} data-msg={m.id} className={cn('flex', coachView ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
          <div className="min-w-0">
            <InviteCard invite={invite} isCoach={coachView} timeZone={zone} viewInvitePath={m.updateAction?.path ? withFrom(m.updateAction.path, fromChatFor(m.id)) : null} peerName={peerName} onChanged={() => router.refresh()} />
            {time}
          </div>
        </li>
      )
    }
    const join = joinOf(u.join)
    if (join) {
      if (!firstJoinMsg.has(m.id)) {
        const linePath = m.updateAction?.path ? withFrom(m.updateAction.path, fromChat) : null
        return (
          <li key={m.id} data-msg={m.id} className={cn('text-center text-xs text-emerald-pearl-readable', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
            {m.body}
            {linePath && <>{' · '}<Link href={linePath} data-log="chat.updateAction" className="font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction?.label ?? 'View booking'}</Link></>}
            <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
          </li>
        )
      }
      const mine = !coachView
      const time = <time dateTime={m.createdAt} className={cn('mt-1 block text-[11px] text-emerald-pearl-readable', mine && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
      return (
        <li key={m.id} data-msg={m.id} className={cn('flex items-start gap-2', mine ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
          {!mine && <span className="flex h-11 w-11 shrink-0 items-center justify-center"><Avatar name={join.askedBy?.name || m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} /></span>}
          <div className="min-w-0">
            <JoinCardView card={join} isCoach={coachView} timeZone={zone} from={`/messages/${threadId}#msg-${m.id}`} onChanged={() => router.refresh()} />
            {time}
          </div>
        </li>
      )
    }
    const lessonRequest = lessonOf(u.lessonRequest)
    const cohost = u.cohostInvite ? cohostOf(u.cohostInvite) : null
    if (cohost) {
      const mine = cohost.side === 'sent'
      const time = <time dateTime={m.createdAt} className={cn('mt-1 block text-[11px] text-emerald-pearl-readable', mine && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
      return (
        <li key={m.id} data-msg={m.id} className={cn('flex items-start gap-2', mine ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
          {!mine && <span className="flex h-11 w-11 shrink-0 items-center justify-center"><Avatar name={cohost.inviter.name} photoUrl={cohost.inviter.photoUrl} size={28} /></span>}
          <div className="min-w-0">
            <CohostCardView card={cohost} from={fromChatFor(m.id)} />
            {time}
          </div>
        </li>
      )
    }
    if (lessonRequest) {
      const mine = !coachView
      const time = <time dateTime={m.createdAt} className={cn('mt-1 block text-[11px] text-emerald-pearl-readable', mine && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
      return (
        <li key={m.id} data-msg={m.id} className={cn('flex items-start gap-2', mine ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
          {!mine && <span className="flex h-11 w-11 shrink-0 items-center justify-center"><Avatar name={lessonRequest.askedBy.name || lessonRequest.player.name} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} /></span>}
          <div className="min-w-0">
            <LessonCardView card={lessonRequest} isCoach={coachView} timeZone={zone} bare={coachView && lessonRequest.state === 'open'} fromPath={fromChatFor(m.id)} onChanged={() => router.refresh()} />
            {time}
          </div>
        </li>
      )
    }
    const move = u.kind === 'booking_moved' && u.bookingId
    const legacy = u.kind === 'invite'
    if (group || (!move && !legacy)) return null
    const rawPath = m.updateAction?.path ?? (move && m.updateAction ? `/b/${encodeURIComponent(move)}` : null)
    const path = rawPath ? withFrom(rawPath, fromChatFor(m.id)) : null
    const time = <time dateTime={m.createdAt} className="mt-1 block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
    const tone = !group && legacy && u.inviteKind ? INVITE_TONE[u.inviteKind] ?? null : null
    const card = (
      <div className="text-left text-[12.5px] text-emerald-pearl-text-on-white">
        <p>{m.body}</p>
        {path && <Link href={path} data-log="chat.updateAction" className="mt-1 inline-flex min-h-11 items-center text-[13px] font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction?.path ? m.updateAction.label : 'View booking'}</Link>}
      </div>
    )
    if (group) return <li key={m.id} className="text-center text-emerald-pearl-text-on-white">{card}{time}</li>
    return (
      <li key={m.id} data-msg={m.id} className={cn('flex', coachView ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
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
      <li key={m.id} data-msg={m.id} className={cn('group flex items-start gap-2', m.mine ? 'justify-end' : 'justify-start', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(menuCanOf(m) ? pinHandlers(m.id) : {})} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
        <div className="w-[85%] min-w-0 max-w-80">
          {m.quote && <QuoteLine name={m.quote.name} oneLine={m.quote.oneLine} deleted={m.quote.deleted} mine={m.mine} onOpen={() => openQuote(m.quote?.id ?? '')} />}
          {loc ? <LocationCard lat={loc.lat} lng={loc.lng} label={loc.label ?? null} address={loc.address ?? null} />
            : <ContactCard name={con?.name ?? 'Contact'} roleLine={con?.roleLine ?? null} viewHref={con?.viewHref ?? null} />}
          {(m.reactions?.length ?? 0) > 0 && <span className="mt-1 flex flex-wrap gap-1">{(m.reactions ?? []).map((r) => <ReactionBadge key={r.emoji} emoji={r.emoji} count={r.count} />)}</span>}
          <time dateTime={m.createdAt} className={cn('mt-0.5 block text-xs text-emerald-pearl-readable', m.mine && 'text-right')} data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
        </div>
        {menuCanOf(m) && <button type="button" aria-label="Message actions" data-log="chat.menu" onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); openMenu(m.id, rect.left + rect.width / 2, rect.bottom) }} className={cn('shrink-0 self-center rounded-full p-1.5 text-emerald-pearl-readable hover:bg-emerald-pearl-pearl-white', menuFor?.id === m.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100')}><MoreHorizontal className="h-5 w-5" aria-hidden="true" /></button>}
      </li>
    )
  }
  const rowOf = (m: Item) => (
  inviteCardOf(m) ?? cardOf(m) ?? (m.kind === 'system' && !group ? (
            <li key={m.id} data-msg={m.id} className={cn('text-center text-emerald-pearl-text-on-white', m.updateAction ? 'text-[13px]' : 'text-xs', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
              {m.body}
              {m.update?.detail && <UpdateDetailLine detail={m.update.detail} />}
              <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
              {m.updateAction?.path && <Link href={withFrom(moneyFocusHref(m.updateAction.path, m.update?.bookingId ?? null, m.update?.registrationId ?? null, m.update?.kind === 'refund') ?? m.updateAction.path, fromChatFor(m.id))} data-log="chat.updateAction" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'mt-1 text-[13px]')}>{m.updateAction.label}</Link>}
            </li>
          ) : m.kind === 'system' ? (
            <li key={m.id} data-msg={m.id} className={cn('text-center text-xs text-emerald-pearl-readable', jump && m.id === jump.anchorId && 'rounded-lg outline outline-2 outline-emerald-pearl-emerald-green')} {...(jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
              {m.body}
              {m.update?.detail && <UpdateDetailLine detail={m.update.detail} />}
              {m.updateAction && <>{m.updateAction.path && <Link href={withFrom(moneyFocusHref(m.updateAction.path, m.update?.bookingId ?? null, m.update?.registrationId ?? null, m.update?.kind === 'refund') ?? m.updateAction.path, fromChatFor(m.id))} className="inline-flex min-h-11 items-center font-semibold text-emerald-pearl-emerald-green underline">{m.updateAction.label}</Link>}</>}
              <time dateTime={m.createdAt} className="block text-[11px] text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}</time>
            </li>
          ) : !group ? (
            <li key={m.id} data-msg={m.id} className={cn('group flex items-start gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', jump && m.id === jump.anchorId && 'outline outline-2 outline-emerald-pearl-emerald-green', m.mine && 'flex-row-reverse')} {...(menuCanOf(m) ? (jump && m.id === jump.anchorId ? { ...pinHandlers(m.id), tabIndex: -1 } : pinHandlers(m.id)) : jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})}>
              {!m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}
              <span className={cn('flex min-w-0 max-w-[78%] flex-col', m.mine ? 'items-end' : 'items-start')}>
                {editingId === m.id ? (
                  <MessageEditor initial={broadcastInitial?.messageId === m.id ? broadcastInitial.body : m.body} against={m.body} onSave={(text) => void saveEdit(m.id, text)} onCancel={() => { setEditingId(null); setBroadcastInitial(null) }} />
                ) : (
                <span className={cn('whitespace-pre-wrap rounded-[18px] px-3 py-2 text-[15px] min-w-0 max-w-full', m.mine ? 'bg-emerald-pearl-emerald-green text-white' : 'bg-[#F2F4F3] text-emerald-pearl-text-on-white')}>
                  {!m.mine && <small className="mb-0.5 block text-[11px] font-semibold text-emerald-pearl-readable" data-log="chat.author">{m.senderName}</small>}
                  {m.quote && <QuoteLine name={m.quote.name} oneLine={m.quote.oneLine} deleted={m.quote.deleted} mine={m.mine} onOpen={() => openQuote(m.quote?.id ?? '')} />}
                  {m.deleted
                    ? <span className={cn('italic', m.mine ? 'text-white/80' : 'text-emerald-pearl-readable')}>{m.body}</span>
                    : <MentionText text={m.body} spans={m.mentionSpans} mine={m.mine} />}
                </span>
                )}
                {(m.reactions?.length ?? 0) > 0 && <span className="mt-1 flex flex-wrap gap-1">{(m.reactions ?? []).map((r) => <ReactionBadge key={r.emoji} emoji={r.emoji} count={r.count} />)}</span>}
                <time dateTime={m.createdAt} className="mt-0.5 text-xs text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}{m.broadcast && m.mine ? broadcastChatTag(broadcastWord, m.broadcast.current === false, m.broadcast.deleted) : null}</time>
                {m.editedAt && !m.deleted && <span className="self-end text-[11px] text-emerald-pearl-readable">Edited</span>}
              </span>
              {menuCanOf(m) && <button type="button" aria-label="Message actions" data-log="chat.menu" onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); openMenu(m.id, rect.left + rect.width / 2, rect.bottom) }} className={cn('shrink-0 self-center rounded-full p-1.5 text-emerald-pearl-readable hover:bg-emerald-pearl-pearl-white', menuFor?.id === m.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100')}><MoreHorizontal className="h-5 w-5" aria-hidden="true" /></button>}
            </li>
          ) : (
            <li key={m.id} data-msg={m.id} className={cn('flex gap-2 rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-pearl-emerald-green', jump && m.id === jump.anchorId && 'outline outline-2 outline-emerald-pearl-emerald-green', m.mine ? 'items-start justify-end' : 'items-end justify-start', 'group')} {...(pinnable(pins.canPin, m.kind, group) ? pinHandlers(m.id) : jump && m.id === jump.anchorId ? { tabIndex: -1 } : {})} {...(menuCanOf(m) ? (jump && m.id === jump.anchorId ? { ...pinHandlers(m.id), tabIndex: -1 } : pinHandlers(m.id)) : {})}>
              {group && !m.mine && <AvatarTap action={resolveTap({ shownAs: m.senderShownAs, profile: m.senderProfile, mine: m.mine, row: m.kind, name: m.senderName, from: `/messages/${threadId}` })} name={m.senderName} photoUrl={tapPhoto(m.senderShownAs, m.senderPhotoUrl)} size={28} />}
              {menuCanOf(m) && <button type="button" aria-label="Message actions" data-log="chat.menu" onClick={(e) => { const rect = e.currentTarget.getBoundingClientRect(); openMenu(m.id, rect.left + rect.width / 2, rect.bottom) }} className={cn('shrink-0 self-center rounded-full p-1.5 text-emerald-pearl-readable hover:bg-emerald-pearl-pearl-white max-md:hidden', menuFor?.id === m.id ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100')}><MoreHorizontal className="h-5 w-5" aria-hidden="true" /></button>}
              <span className={cn('flex min-w-0 max-w-[80%] flex-col', m.mine ? 'items-end' : 'items-start')}>
                {editingId === m.id ? (
                  <MessageEditor initial={broadcastInitial?.messageId === m.id ? broadcastInitial.body : m.body} against={m.body} onSave={(text) => void saveEdit(m.id, text)} onCancel={() => { setEditingId(null); setBroadcastInitial(null) }} />
                ) : (
                <span className={cn('whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm min-w-0 max-w-full', m.isAnnouncement ? 'border border-l-4 border-[#e2b579] border-l-[#a65013] bg-[#fff3df] text-[#422006]' : m.mine ? 'bg-emerald-pearl-emerald-green text-white' : 'bg-[#F2F4F3] text-emerald-pearl-text-on-white')}>{group && !m.mine && <small className="mb-0.5 block text-[11px] text-emerald-pearl-readable" data-log="chat.author"><b className="font-bold">{m.senderName}</b>{m.parentLine ? ` · ${m.parentLine}` : null}</small>}{m.isAnnouncement && <small className="mb-[5px] flex items-center gap-[5px] border-b border-[#ebcfa7] pb-1 text-[11px] font-[750] text-[#713f12]" data-announcement><span aria-hidden="true">📌</span> {PIN_COPY.announcementLabel}</small>}{m.quote && <QuoteLine name={m.quote.name} oneLine={m.quote.oneLine} deleted={m.quote.deleted} mine={m.mine && !m.isAnnouncement} onOpen={() => openQuote(m.quote?.id ?? '')} />}{m.deleted ? <span className={cn('italic', m.mine ? 'text-white/80' : 'text-emerald-pearl-readable')}>{m.body}</span> : <MentionText text={m.body} spans={m.mentionSpans} mine={m.mine && !m.isAnnouncement} />}</span>
                )}
                {(m.reactions?.length ?? 0) > 0 && <span className="mt-1 flex flex-wrap gap-1">{(m.reactions ?? []).map((r) => <ReactionBadge key={r.emoji} emoji={r.emoji} count={r.count} />)}</span>}
                <time dateTime={m.createdAt} className="mt-0.5 text-xs text-emerald-pearl-readable" data-log="chat.time">{messageTime(m.createdAt, zone)}{m.broadcast && m.mine ? broadcastChatTag(broadcastWord, m.broadcast.current === false, m.broadcast.deleted) : null}</time>
                {m.editedAt && !m.deleted && <span className="self-end text-[11px] text-emerald-pearl-readable">Edited</span>}
              </span>
            </li>
          )
  ))

  if (denied) return null
  return (
    <>
      {!group && <FollowBanner follow={follow} peerFirst={peerFirst} peerUserId={peerUserId} comingBooking={comingBooking} />}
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
                <span className="min-w-0">{needsAction && entry.items.some((m) => isAnswerable(m)) && <AnswerDot className="mr-2 inline-block align-middle" />}<b className="text-emerald-pearl-text-on-white">{entry.items.length} updates</b> · {runSummary(entry.items.map((m) => m.update!.title))}</span>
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
      {broadcastAsk && (
        <Sheet title={broadcastAsk.action === 'edit' ? broadcastEditTitle(broadcastAsk.heads, broadcastAsk.single ? firstNameOf(broadcastAsk.single) : null, broadcastAsk.reach) : 'Delete this message?'} open onClose={() => setBroadcastAsk(null)}>
          <div className="space-y-3">
            <p className="text-sm text-emerald-pearl-readable">{broadcastAsk.action === 'edit' ? broadcastEditExplainer(broadcastWord, broadcastAsk.body, broadcastAsk.stale, broadcastAsk.blocked) : broadcastDeleteLine(broadcastAsk.heads, broadcastAsk.single, broadcastAsk.blocked)}</p>
            <div className="flex gap-2">
              {broadcastAsk.action === 'edit' ? (
                <EpButton onClick={() => { setBroadcastInitial({ messageId: broadcastAsk.messageId, body: broadcastAsk.body }); setEditingId(broadcastAsk.messageId); setBroadcastAsk(null) }} data-log="chat.broadcast.editAsk">Edit</EpButton>
              ) : (
                <EpButton onClick={() => void doBroadcastDelete(broadcastAsk)} data-log="chat.broadcast.deleteAsk">Delete</EpButton>
              )}
              <EpButton variant="secondary" onClick={() => setBroadcastAsk(null)} data-log="chat.broadcast.back">Back</EpButton>
            </div>
          </div>
        </Sheet>
      )}
      {menuFor && menuMessage && (
        <MessageMenu threadId={threadId} chatBoundary={chatBoundary} message={menuMessage} group={group} peerFirst={peerFirst}
          reportHref={group ? `/messages/${threadId}/settings/report` : `/messages/${threadId}/report?select=${menuMessage.id}`} at={{ x: menuFor.x, y: menuFor.y }}
          limited={Boolean(cantSend) || (left !== null && left <= 0)}
          onQuote={quoteMessage} onEdit={editAction} onPin={(id) => void togglePin(id)} onDeleteBroadcast={(id) => void openBroadcastAsk(id, 'delete')} broadcast={Boolean(menuMessage.broadcastId)}
          onChanged={() => void refreshMessages()} onClose={closeMenu} />
      )}
      {replyPrivately ? (
        <div className="mt-3 space-y-2 pb-3 text-center">
          <p className="text-sm text-emerald-pearl-readable">{cantSend ?? MESSAGE_COPY.announcement.replace('{coach}', replyPrivately.coach)}</p>
          <Button variant="outline" onClick={replyToCoach} data-log="chat.replyPrivately">{C.replyPrivately}</Button>
        </div>
      ) : blocked ? (
        <div className="mt-3 space-y-2 pb-3 text-center">
          <p className="text-sm text-emerald-pearl-readable">{blockedLine}</p>
          {blocked.me && !blocked.reported && <Button variant="outline" onClick={unblock} data-log="chat.unblock">{L.unblock}</Button>}
        </div>
      ) : cantSend ? (
        <p className="mt-3 pb-3 text-center text-sm text-emerald-pearl-readable">{cantSend}</p>
      ) : !group && left !== null && left <= 0 ? (
        <div className="mt-3 pb-3"><QuotaNote messagesLeft={0} peerFirst={peerFirst} /></div>
      ) : (
      <>
        {!group && left !== null && left > 0 && <div className="pt-2"><QuotaNote messagesLeft={left} peerFirst={peerFirst} /></div>}
        {quoteOf && (
          <div className="flex items-center gap-2 rounded-[10px] border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pearl-white px-3 py-2">
            <div className="min-w-0 flex-1 text-sm text-emerald-pearl-text-on-white"><b className="block truncate font-semibold">{quoteOf.name}</b><span className="block truncate">{quoteOf.oneLine}</span></div>
            <button type="button" aria-label="Remove quote" onClick={() => setQuoteOf(null)} data-log="chat.quote.clear" className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-emerald-pearl-readable"><X className="h-5 w-5" aria-hidden="true" /></button>
          </div>
        )}
        <form className="-mx-4 flex gap-2 border-t border-emerald-pearl-jade-mint/30 px-3 pb-2 pt-2 md:pb-3" onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}>
          {(!group && left !== null) ? null : <TrayPlusButton onClick={() => setTraySignal((n) => n + 1)} />}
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
          <span className="relative min-w-0 flex-1">
          <textarea ref={composer} id="composer" rows={1} value={draft} placeholder="" readOnly={group && sending}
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
            className="min-h-11 w-full min-w-0 resize-none rounded-[9px] border border-emerald-pearl-jade-mint bg-emerald-pearl-pure-white px-[14px] py-[9px] text-base text-emerald-pearl-text-on-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-emerald-pearl-emerald-green" />
          {draft === '' && <span aria-hidden className="pointer-events-none absolute inset-0 truncate px-[14px] py-[9px] text-base leading-6 text-emerald-pearl-readable">{placeholder ?? C.message}</span>}
          </span>
          <EpButton type="submit" onPointerDown={(e) => { if (document.activeElement === composer.current) e.preventDefault() }} surface="sheet" variant="primary" className="min-h-11 rounded-[8px] px-3 py-[7px] text-[13px]" disabled={sending || composing || unverified || !draft.trim()} data-log="chat.send">{C.send}</EpButton>
        </form>
        <ChatTray threadId={threadId} chatBoundary={chatBoundary} canInvite={canInvite} people={people} targets={targets} hitting={hitting} openSignal={traySignal} closeSignal={trayClose} peerFirst={group ? null : peerFirst} coachViewer={coachViewer}
          onSent={(sent: SentMessage, card) => changeOwn((list) => [...list, toItem({ ...sent, kind: 'text', senderShownAs: null, senderProfile: null, mentionSpans: undefined, location: card?.location ?? null, contact: card?.contact ?? null })])} />
      </>
      )}
    </>
  )
}
