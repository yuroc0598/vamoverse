"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, MessageCircle, MoreHorizontal, Users } from 'lucide-react'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { listMessages } from '@/api/sdk.gen'
import { deleteBroadcast, getBroadcast, listBroadcasts, patchBroadcast, postBroadcast, retryBroadcast, type BroadcastDelivery, type BroadcastDetail, type BroadcastItem, type BroadcastRecipient } from '@/lib/chat-actions'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { BroadcastRecipients, RecipientRow } from '@/components/chat/broadcast-recipients'
import { MessageEditor } from '@/components/chat/message-editor'
import { broadcastBar, broadcastDeleteLine, broadcastLateLine, broadcastUnreached, changedLine, firstNameOf, groupContinueError, groupNotInLine, groupSendCopy, joinNames, notSentLine, recipientsCount, refusalToast, sendRouteFor, sendSets, sentLine, sentPartialToast, sentToast, splitAudience, uniqueRecipients, unsentNames } from '@/lib/broadcasts'
import { GROUP_DETAILS_COPY as PIN_COPY } from '@/lib/format'
import { messageTime } from '@/lib/message-time'
import { cn } from '@/lib/utils'

const keyOf = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

function useLazyDetail(item: BroadcastItem | null, chatBoundary: string | null): BroadcastDetail | null {
  const [detail, setDetail] = useState<BroadcastDetail | null>(null)
  const id = item?.id ?? null
  const failed = item?.failed ?? 0
  const gone = item?.gone ?? 0
  useEffect(() => {
    setDetail(null)
    if (!id || (failed === 0 && gone === 0)) return
    let live = true
    void send(getBroadcast, { path: { broadcastId: id }, headers: { 'X-Page-Session': chatBoundary } })
      .then((d) => { if (live) setDetail(d) })
      .catch(() => null)
    return () => { live = false }
  }, [id, failed, gone, chatBoundary])
  return detail
}

function BroadcastRow({ item, zone, chatBoundary, onOpenSent, onMenu, onRetry }: {
  item: BroadcastItem
  zone: string
  chatBoundary: string | null
  onOpenSent: (item: BroadcastItem) => void
  onMenu: (item: BroadcastItem) => void
  onRetry: (item: BroadcastItem) => void
}) {
  const detail = useLazyDetail(item, chatBoundary)
  const [groupTitle, setGroupTitle] = useState<string | null>(null)
  const groupThreadId = item.mode === 'group' ? item.threadId : null
  useEffect(() => {
    if (!groupThreadId) return
    let live = true
    void send(listMessages, { path: { threadId: groupThreadId }, query: { limit: 1 }, headers: { 'X-Page-Session': chatBoundary } })
      .then(({ thread }) => { if (live) setGroupTitle(thread.title) })
      .catch(() => null)
    return () => { live = false }
  }, [groupThreadId, chatBoundary])
  const bad = detail ? detail.deliveries.filter((d) => d.state === 'failed' || d.state === 'gone') : []
  const unsent = notSentLine(bad.map((d) => d.name))
  const late = broadcastLateLine(item as BroadcastItem & { late?: number | null })
  return (
    <li data-broadcast={item.id} className="flex items-start justify-end gap-2">
      <span className="flex min-w-0 max-w-[85%] flex-col items-end">
        {item.deleted ? (
          <span className="whitespace-pre-wrap rounded-[18px] border border-emerald-pearl-jade-mint/30 bg-emerald-pearl-pearl-white px-3 py-2 text-[15px] italic text-emerald-pearl-readable">Message deleted</span>
        ) : (
          <span className="whitespace-pre-wrap rounded-[18px] bg-emerald-pearl-emerald-green px-3 py-2 text-[15px] text-white">{item.body}</span>
        )}
        <span className="mt-0.5 text-xs text-emerald-pearl-readable">
          <time dateTime={item.createdAt} data-log="chat.time">{messageTime(item.createdAt, zone)}</time>
          {' · '}
          {item.mode === 'group' && item.threadId ? (
            <Link href={`/messages/${item.threadId}`} data-log="chat.broadcast.openGroup" className="underline">sent to the group {groupTitle ?? '…'} ›</Link>
          ) : (
            <button type="button" onClick={() => onOpenSent(item)} data-log="chat.broadcast.openSent" className="underline">{sentLine(item.sent, item.deleted ? 0 : item.failed)}{late ? ` · ${late}` : ''} ›</button>
          )}
        </span>
        {item.failed > 0 && !item.deleted && (
          <span role="alert" className={cn('mt-1 text-sm', EP.text.danger)}>{unsent ?? 'Not sent.'} <button type="button" onClick={() => onRetry(item)} data-log="chat.broadcast.retry" className="font-semibold underline">Try again</button></span>
        )}
      </span>
      {(!item.deleted || late !== null) && (
        <button type="button" aria-label="Message actions" data-log="chat.menu" onClick={() => onMenu(item)} className="shrink-0 self-center rounded-full p-1.5 text-emerald-pearl-readable hover:bg-emerald-pearl-pearl-white"><MoreHorizontal className="h-5 w-5" aria-hidden="true" /></button>
      )}
    </li>
  )
}

function DeliveryRow({ delivery, deleted, link }: { delivery: BroadcastDelivery; deleted: boolean; link: boolean }) {
  const parts = [!delivery.current ? (deleted ? 'Not deleted' : 'Earlier text') : ''].filter(Boolean)
  const sub = parts.join(' · ')
  const body = (
    <>
      <b className={cn('block truncate text-[15px] font-semibold', EP.text.title)}>{delivery.name}</b>
      {sub && <span className="block truncate text-sm text-emerald-pearl-readable">{sub}</span>}
    </>
  )
  if (link) {
    return (
      <Link href={`/messages/${delivery.threadId}`} data-log="chat.broadcast.openDelivery" className="block min-h-11 py-1">
        {body}
      </Link>
    )
  }
  return <span className="block min-h-11 py-1 text-emerald-pearl-readable">{body}</span>
}

export function AllStudentsView({ audience, initialItems, players, chatBoundary, zone }: {
  audience: BroadcastRecipient[]
  initialItems: BroadcastItem[]
  players: boolean
  chatBoundary: string | null
  zone: string
}) {
  const word = players ? 'players' : 'students'
  const title = players ? 'All players' : 'All students'
  const router = useRouter()
  const [items, setItems] = useState(initialItems)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(audience.filter((r) => r.active).map((r) => r.userId)))
  const [draft, setDraft] = useState('')
  const [recipientsOpen, setRecipientsOpen] = useState(false)
  const [ask, setAsk] = useState<{ text: string; to: BroadcastRecipient[] } | null>(null)
  const [solo, setSolo] = useState<{ text: string; to: BroadcastRecipient } | null>(null)
  const [groupName, setGroupName] = useState('')
  const [groupFirst, setGroupFirst] = useState('')
  const [groupOpen, setGroupOpen] = useState(false)
  const [groupStep, setGroupStep] = useState<'pick' | 'name'>('pick')
  const [groupPicked, setGroupPicked] = useState<Set<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [sentItem, setSentItem] = useState<BroadcastItem | null>(null)
  const [sentDetail, setSentDetail] = useState<BroadcastDetail | null>(null)
  const [menuFor, setMenuFor] = useState<BroadcastItem | null>(null)
  const [editField, setEditField] = useState<BroadcastItem | null>(null)
  const [deleteAsk, setDeleteAsk] = useState<{ item: BroadcastItem; detail: BroadcastDetail } | null>(null)

  const to = uniqueRecipients(audience.filter((r) => selected.has(r.userId)))
  const { active } = splitAudience(audience)
  const max = active.length + to.filter((r) => !r.active).length

  function toggle(userId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  async function refresh() {
    const latest = await send(listBroadcasts, { query: { limit: 50 }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (latest) setItems(latest.items)
  }

  function openSend() {
    const text = draft.trim()
    if (!text) {
      toast.error('Write a message first.')
      return
    }
    if (to.length === 0) {
      toast.error('Pick at least one person.')
      return
    }
    const snapshot = { text, to: [...to] }
    if (sendRouteFor(snapshot.to.length) === 'solo') setSolo({ text: snapshot.text, to: snapshot.to[0] })
    else setAsk(snapshot)
  }

  async function doSendPrivate(snapshot: { text: string; to: BroadcastRecipient[] }) {
    const { excludedUserIds, includedUserIds } = sendSets(new Set(snapshot.to.map((r) => r.userId)), audience)
    setSending(true)
    try {
      const result = await send(postBroadcast, { body: { body: snapshot.text, mode: 'private', excludedUserIds, includedUserIds }, headers: { 'X-Page-Session': chatBoundary } }, keyOf())
      if (result.sent === 0) {
        toast.error(notSentLine(unsentNames(result)) ?? 'Not sent.')
        setAsk(null)
        setSolo(null)
      } else {
        if (result.sent === snapshot.to.length) toast.success(sentToast(result.sent, null))
        else toast.success(sentPartialToast(result.sent, snapshot.to.length))
        setDraft('')
        setAsk(null)
        setSolo(null)
      }
      await refresh()
    } catch (error) {
      toast.error(refusalToast(error, snapshot.to))
    } finally {
      setSending(false)
    }
  }

  async function doSendGroup(snapshot: { text: string; to: BroadcastRecipient[] }, name: string) {
    const trimmed = name.trim()
    if (!trimmed) {
      toast.error('Add a group name.')
      return
    }
    if (!snapshot.text.trim()) {
      toast.error('Write a message first.')
      return
    }
    const { excludedUserIds, includedUserIds } = sendSets(new Set(snapshot.to.map((r) => r.userId)), audience)
    setSending(true)
    try {
      const result = await send(postBroadcast, { body: { body: snapshot.text, mode: 'group', name: trimmed, excludedUserIds, includedUserIds }, headers: { 'X-Page-Session': chatBoundary } }, keyOf())
      toast.success(sentToast(result.sent, result.mode === 'group' ? trimmed : null))
      if (result.threadId) {
        router.push(`/messages/${result.threadId}`)
        return
      }
      setDraft('')
      setGroupName('')
      setAsk(null)
      setGroupOpen(false)
      await refresh()
    } catch (error) {
      toast.error(refusalToast(error, snapshot.to))
    } finally {
      setSending(false)
    }
  }

  async function openSent(item: BroadcastItem) {
    setSentItem(item)
    setSentDetail(null)
    const detail = await send(getBroadcast, { path: { broadcastId: item.id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (detail) setSentDetail(detail)
  }

  async function doRetry(item: BroadcastItem) {
    try {
      const result = await send(retryBroadcast, { path: { broadcastId: item.id }, headers: { 'X-Page-Session': chatBoundary } }, keyOf())
      const total = result.sent + result.failed.length + result.gone.length
      if (result.failed.length === 0 && result.gone.length === 0) toast.success(sentToast(result.sent, null))
      else toast.success(sentPartialToast(result.sent, total))
      await refresh()
      if (sentItem?.id === item.id) {
        const detail = await send(getBroadcast, { path: { broadcastId: item.id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
        if (detail) setSentDetail(detail)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }


  async function saveBroadcastEdit(item: BroadcastItem, text: string) {
    try {
      const result = await send(patchBroadcast, { path: { broadcastId: item.id }, body: { body: text }, headers: { 'X-Page-Session': chatBoundary } }, keyOf())
      const updated = result.deliveries.filter((d) => d.updated)
      const single = updated.length === 1 ? (updated[0].name ?? null) : null
      toast.success(changedLine(result.changed, result.total, single))
      setEditField(null)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  async function openDeleteAsk(item: BroadcastItem) {
    setMenuFor(null)
    const detail = await send(getBroadcast, { path: { broadcastId: item.id }, headers: { 'X-Page-Session': chatBoundary } }).catch(() => null)
    if (detail) setDeleteAsk({ item, detail })
    else toast.error('Something went wrong.')
  }

  async function doDelete(item: BroadcastItem) {
    try {
      await send(deleteBroadcast, { path: { broadcastId: item.id }, headers: { 'X-Page-Session': chatBoundary } }, keyOf())
      toast.success('Message deleted.')
      setDeleteAsk(null)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    }
  }

  const groupCopy = ask ? groupSendCopy(ask.to.filter((r) => !r.connected).map((r) => firstNameOf(r.name)), ask.to.length) : null
  const groupOut = ask ? groupNotInLine(ask.to.filter((r) => !r.connected).map((r) => r.name)) : null
  const sentBad = sentDetail ? sentDetail.deliveries.filter((d) => d.state === 'failed') : []
  const sentOk = sentDetail ? sentDetail.deliveries.filter((d) => d.state === 'sent') : []
  const sentGone = sentDetail ? sentDetail.deliveries.filter((d) => d.state === 'gone') : []

  return (
    <div className="flex min-h-[calc(100dvh-15rem)] flex-col space-y-4">
      <button type="button" onClick={() => setRecipientsOpen(true)} data-log="chat.broadcast.recipients"
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-emerald-pearl-pearl-white px-3 py-2 text-left text-[15px] font-medium text-emerald-pearl-text-on-white">
        {broadcastBar(to, max, to.length === 1 ? firstNameOf(to[0].name) : '', word)}
        <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-emerald-pearl-readable" />
      </button>

      {items.length === 0 ? (
        <p className="flex-1 py-6 text-center text-sm text-emerald-pearl-readable">No broadcasts yet</p>
      ) : (
        <ul aria-label={title} className="flex-1 space-y-3">
          {items.map((item) => editField?.id === item.id ? (
            <li key={item.id}>
              <MessageEditor initial={item.body} onSave={(text) => void saveBroadcastEdit(item, text)} onCancel={() => setEditField(null)} />
            </li>
          ) : (
            <BroadcastRow key={item.id} item={item} zone={zone} chatBoundary={chatBoundary}
              onOpenSent={(i) => void openSent(i)} onMenu={setMenuFor} onRetry={(i) => void doRetry(i)} />
          ))}
        </ul>
      )}

      <div className="sticky bottom-[var(--tab-bar-height,calc(62px+env(safe-area-inset-bottom)))] -mx-1 flex items-center gap-2 bg-white/95 px-1 py-3 backdrop-blur md:bottom-0">
        <label htmlFor="broadcast-composer" className="sr-only">Message everyone</label>
        <input id="broadcast-composer" value={draft} onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') openSend() }}
          placeholder="Message everyone" autoComplete="off"
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-emerald-pearl-jade-mint/60 px-3 text-[15px] text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable" />
        <EpButton onClick={openSend} disabled={sending} data-log="chat.broadcast.send">Send</EpButton>
      </div>

      <Sheet title="Recipients" open={recipientsOpen} onClose={() => setRecipientsOpen(false)}>
        <BroadcastRecipients audience={audience} selected={selected} max={max} word={word} onToggle={toggle} onDone={() => setRecipientsOpen(false)} />
      </Sheet>

      <Sheet title="How do you want to send it?" open={ask !== null} onClose={() => setAsk(null)}>
        {ask && (
          <div className="space-y-3">
            <p className="text-[15px] text-emerald-pearl-text-on-white">“{ask.text}”</p>
            <button type="button" onClick={() => void doSendPrivate(ask)} disabled={sending} data-log="chat.broadcast.sendPrivate"
              className="flex w-full items-center gap-3 rounded-xl bg-emerald-pearl-pearl-white px-3 py-3 text-left disabled:opacity-60">
              <MessageCircle aria-hidden className="h-6 w-6 shrink-0 text-emerald-pearl-emerald-green" />
              <span><b className={cn('block text-[15px]', EP.text.title)}>Private chats</b>
              <span className="block text-sm text-emerald-pearl-readable">Only you see the replies.</span></span>
            </button>
            {groupCopy && groupCopy.possible ? (
              <button type="button" onClick={() => { setGroupPicked(new Set(ask.to.filter((r) => r.connected).map((r) => r.userId))); setGroupFirst(ask.text); setGroupName(''); setGroupStep('pick'); setGroupOpen(true) }} disabled={sending} data-log="chat.broadcast.sendGroup"
                className="flex w-full items-center gap-3 rounded-xl bg-emerald-pearl-pearl-white px-3 py-3 text-left disabled:opacity-60">
                <Users aria-hidden className="h-6 w-6 shrink-0 text-emerald-pearl-emerald-green" />
                <span><b className={cn('block text-[15px]', EP.text.title)}>New group</b>
                <span className="block text-sm text-emerald-pearl-readable">{groupCopy.sub}</span></span>
              </button>
            ) : groupCopy ? (
              <p className="text-sm text-emerald-pearl-readable">{groupCopy.sub}</p>
            ) : null}
          </div>
        )}
      </Sheet>

      <Sheet title={solo ? `Send to ${firstNameOf(solo.to.name)}?` : 'Send'} open={solo !== null} onClose={() => setSolo(null)}>
        {solo && (
          <div className="space-y-3">
            <p className="text-[15px] text-emerald-pearl-text-on-white">“{solo.text}”</p>
            <div className="flex gap-2">
              <EpButton onClick={() => void doSendPrivate({ text: solo.text, to: [solo.to] })} disabled={sending} data-log="chat.broadcast.sendSolo">Send</EpButton>
              <EpButton variant="secondary" onClick={() => setSolo(null)} data-log="chat.broadcast.back">Back</EpButton>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet title="New group" open={groupOpen} onClose={() => setGroupOpen(false)}>
        {ask && groupStep === 'pick' && (
          <div className="space-y-3">
            {groupOut && <p className="text-sm text-emerald-pearl-readable">{groupOut}</p>}
            <p className="text-sm text-emerald-pearl-readable">{groupPicked.size} {groupPicked.size === 1 ? 'person' : 'people'} picked. Tap a name to leave it out.</p>
            <div className="divide-y divide-emerald-pearl-jade-mint/30">
              {ask.to.filter((r) => r.connected).map((r) => (
                <RecipientRow key={r.userId} person={r} checked={groupPicked.has(r.userId)}
                  onToggle={() => setGroupPicked((prev) => { const next = new Set(prev); if (next.has(r.userId)) next.delete(r.userId); else next.add(r.userId); return next })} />
              ))}
            </div>
            <div className="flex gap-2">
              <EpButton onClick={() => { const err = groupContinueError(groupPicked.size); if (err) toast.error(err); else setGroupStep('name') }} disabled={sending} data-log="chat.broadcast.continueGroup">Continue ({groupPicked.size})</EpButton>
              <EpButton variant="secondary" onClick={() => setGroupOpen(false)} data-log="chat.broadcast.back">Cancel</EpButton>
            </div>
          </div>
        )}
        {ask && groupStep === 'name' && (
          <div className="space-y-3">
            <div>
              <label htmlFor="broadcast-group-name" className={cn('mb-1 block text-sm font-medium', EP.text.title)}>Name</label>
              <input id="broadcast-group-name" value={groupName} onChange={(e) => setGroupName(e.currentTarget.value)}
                placeholder="Group name" autoComplete="off" data-log="chat.broadcast.groupName"
                className="min-h-11 w-full rounded-xl border border-emerald-pearl-jade-mint/60 px-3 text-[15px] text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable" />
            </div>
            <div>
              <label htmlFor="broadcast-group-first" className={cn('mb-1 block text-sm font-medium', EP.text.title)}>First message</label>
              <input id="broadcast-group-first" value={groupFirst} onChange={(e) => setGroupFirst(e.currentTarget.value)}
                autoComplete="off" data-log="chat.broadcast.groupFirst"
                className="min-h-11 w-full rounded-xl border border-emerald-pearl-jade-mint/60 px-3 text-[15px] text-emerald-pearl-text-on-white placeholder:text-emerald-pearl-readable" />
            </div>
            <div className="flex gap-2">
              <EpButton onClick={() => void doSendGroup({ text: groupFirst, to: ask.to.filter((r) => groupPicked.has(r.userId)) }, groupName)} disabled={sending} data-log="chat.broadcast.createGroup">Create group and send</EpButton>
              <EpButton variant="secondary" onClick={() => setGroupStep('pick')} data-log="chat.broadcast.back">Back</EpButton>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet title="Recipients" open={sentItem !== null} onClose={() => { setSentItem(null); setSentDetail(null) }}>
        {sentItem && (
          <div className="space-y-4">
            <p className="text-sm text-emerald-pearl-readable">{recipientsCount(sentItem.sent, sentItem.sent + sentItem.failed)}</p>
            <p className="rounded-xl bg-emerald-pearl-pearl-white px-3 py-2 text-[15px] text-emerald-pearl-text-on-white">{sentItem.deleted ? 'Message deleted' : `“${sentItem.body}”`}</p>
            {sentBad.length > 0 && !sentItem.deleted && (
              <section aria-label={`Not sent · ${sentBad.length}`}>
                <h3 className={cn('mb-1 text-[15px] font-semibold', EP.text.title)}>Not sent · {sentBad.length}</h3>
                <div className="divide-y divide-emerald-pearl-jade-mint/30">
                  {sentBad.map((d) => <DeliveryRow key={d.userId} delivery={d} deleted={sentItem.deleted} link={false} />)}
                </div>
                <EpButton onClick={() => void doRetry(sentItem)} data-log="chat.broadcast.retryDetail">Try again</EpButton>
              </section>
            )}
            <section aria-label={`Sent · ${sentOk.length}`}>
              <h3 className={cn('mb-1 text-[15px] font-semibold', EP.text.title)}>Sent · {sentOk.length}</h3>
              <div className="divide-y divide-emerald-pearl-jade-mint/30">
                {sentOk.map((d) => <DeliveryRow key={d.userId} delivery={d} deleted={sentItem.deleted} link />)}
              </div>
            </section>
            {sentGone.length > 0 && (
              <section aria-label={`Can’t get it any more · ${sentGone.length}`}>
                <h3 className={cn('mb-1 text-[15px] font-semibold', EP.text.title)}>Can’t get it any more · {sentGone.length}</h3>
                <div className="divide-y divide-emerald-pearl-jade-mint/30">
                  {sentGone.map((d) => <DeliveryRow key={d.userId} delivery={d} deleted={sentItem.deleted} link={false} />)}
                </div>
              </section>
            )}
          </div>
        )}
      </Sheet>

      <Sheet title={PIN_COPY.messageActions} open={menuFor !== null} onClose={() => setMenuFor(null)}>
        {menuFor && (
          <div className="space-y-2">
            {!menuFor.deleted && (
            <button type="button" onClick={() => { setEditField(menuFor); setMenuFor(null) }} data-log="chat.broadcast.edit"
              className="flex min-h-11 w-full items-center rounded-xl bg-emerald-pearl-pearl-white px-3 text-[15px] font-medium text-emerald-pearl-text-on-white">Edit</button>
            )}
            <button type="button" onClick={() => void openDeleteAsk(menuFor)} data-log="chat.broadcast.delete"
              className="flex min-h-11 w-full items-center rounded-xl bg-emerald-pearl-pearl-white px-3 text-[15px] font-medium text-emerald-pearl-text-on-white">Delete</button>
          </div>
        )}
      </Sheet>


      <Sheet title="Delete this message?" open={deleteAsk !== null} onClose={() => setDeleteAsk(null)}>
        {deleteAsk && (
          <div className="space-y-3">
            <p className="text-sm text-emerald-pearl-readable">
              {(() => {
                const sent = deleteAsk.detail.deliveries.filter((d) => d.state === 'sent')
                const stale = sent.filter((d) => !d.current)
                if (deleteAsk.item.deleted && stale.length > 0) {
                  const done = sent.length - stale.length
                  return `You deleted it for ${done} of ${sent.length} ${sent.length === 1 ? 'person' : 'people'}. This deletes it for ${joinNames(stale.map((d) => firstNameOf(d.name)))}, too.`
                }
                const out = broadcastUnreached(deleteAsk.detail.deliveries)
                return broadcastDeleteLine(deleteAsk.detail.deliveries.length, deleteAsk.detail.deliveries[0]?.name ?? null, out)
              })()}
            </p>
            <div className="flex gap-2">
              <EpButton onClick={() => void doDelete(deleteAsk.item)} data-log="chat.broadcast.deleteAsk">Delete</EpButton>
              <EpButton variant="secondary" onClick={() => setDeleteAsk(null)} data-log="chat.broadcast.back">Back</EpButton>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  )
}
