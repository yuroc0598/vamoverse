"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Copy, Flag, Pencil, Pin, Quote, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { send } from '@/lib/client/actions'
import { deleteMessage, deleteReaction, putReaction } from '@/api/sdk.gen'
import type { MessageCan, MessageReaction } from '@/api/types.gen'
import { REACTION_EMOJI, deleteConfirmCopy, menuActions, showReactionCount, type MessageAction } from '@/lib/message-actions'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export interface MenuMessage {
  id: string
  body: string
  mine: boolean
  can: MessageCan
  reactions: MessageReaction[]
  pinned: boolean
  pinId: string | null
  broadcastId?: string | null
}

const ACTION_COPY: Record<MessageAction, string> = {
  quote: 'Quote',
  copy: 'Copy',
  edit: 'Edit',
  delete: 'Delete',
  report: 'Report',
  pin: 'Pin',
}

export function ReactionBadge({ emoji, count }: { emoji: string; count: number }) {
  return (
    <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pure-white px-1.5 py-0.5 text-xs shadow-sm">
      <span aria-hidden="true">{emoji}</span>
      {showReactionCount(count) && <span className="font-semibold text-emerald-pearl-text-on-white">{count}</span>}
    </span>
  )
}

export function QuoteLine({ name, oneLine, deleted, mine, onOpen }: { name: string; oneLine: string; deleted: boolean; mine: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} data-log="chat.quote.open"
      className={cn('mb-1 block w-full truncate rounded-md border-l-2 px-2 py-1 text-left text-xs',
        mine ? 'border-white/70 bg-white/20 text-white' : 'border-emerald-pearl-emerald-green bg-emerald-pearl-jade-mint/40 text-emerald-pearl-text-on-white')}>
      <b className="block truncate font-semibold">{name}</b>
      <span className="block truncate">{deleted ? 'Message deleted' : oneLine}</span>
    </button>
  )
}

export function MessageMenu({ threadId, chatBoundary, message, group, peerFirst, reportHref, at, limited = false, broadcast = false, onQuote, onEdit, onPin, onDeleteBroadcast, onChanged, onClose }: {
  threadId: string
  chatBoundary: string | null
  message: MenuMessage
  group: boolean
  peerFirst: string
  reportHref: string
  at?: { x: number; y: number }
  limited?: boolean
  broadcast?: boolean
  onQuote: (messageId: string) => void
  onEdit: (messageId: string) => void
  onPin: (messageId: string) => void
  onDeleteBroadcast?: (messageId: string) => void
  onChanged: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const mine = { path: { threadId, messageId: message.id }, headers: { 'X-Page-Session': chatBoundary } }
  const confirm = deleteConfirmCopy(group, peerFirst)
  const pos = at ?? { x: 16, y: 16 }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const style: React.CSSProperties = typeof window === 'undefined'
    ? { left: pos.x, top: pos.y }
    : {
        left: Math.max(8, Math.min(pos.x - 150, window.innerWidth - 316)),
        ...(pos.y > window.innerHeight - 360 ? { bottom: Math.max(8, window.innerHeight - pos.y + 8) } : { top: pos.y + 8 }),
      }

  async function react(emoji: string) {
    const active = message.reactions.some((r) => r.emoji === emoji && r.mine)
    if (busy) return
    setBusy(true)
    try {
      if (active) await send(deleteReaction, mine)
      else await send(putReaction, { ...mine, body: { emoji } })
      onChanged()
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (busy) return
    setBusy(true)
    try {
      await send(deleteMessage, mine)
      onChanged()
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  async function togglePin() {
    onPin(message.id)
    onClose()
  }

  function copy() {
    void navigator.clipboard.writeText(message.body).then(
      () => onClose(),
      () => toast.error('Something went wrong.'),
    )
  }

  const icons = { quote: Quote, copy: Copy, edit: Pencil, delete: Trash2, report: Flag, pin: Pin }
  const actions: MessageAction[] = limited
    ? ['copy', ...(!message.mine && message.can.report ? ['report' as const] : [])]
    : menuActions(message.can)

  const body = confirmingDelete ? (
    <div className="space-y-3">
      <p className={cn('text-sm font-semibold', EP.text.title)}>{confirm.title}</p>
      <p className={cn('text-sm', EP.text.secondary)}>{confirm.body}</p>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void remove()} data-log="chat.delete.confirm"
          className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-emerald-pearl-alert-red px-4 text-sm font-semibold text-white disabled:opacity-50">Delete</button>
        <button type="button" onClick={() => setConfirmingDelete(false)} data-log="chat.delete.back"
          className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-emerald-pearl-jade-mint px-4 text-sm font-semibold text-emerald-pearl-text-on-white">Back</button>
      </div>
    </div>
  ) : (
    <div>
      {message.can.react && !limited && (
        <div role="group" aria-label="Reactions" className="flex items-center justify-between gap-1 rounded-2xl border border-emerald-pearl-jade-mint/60 bg-emerald-pearl-pure-white px-2 py-1.5">
          {REACTION_EMOJI.map((emoji) => {
            const active = message.reactions.some((r) => r.emoji === emoji && r.mine)
            return (
              <button key={emoji} type="button" disabled={busy} aria-pressed={active} data-log="chat.react" onClick={() => void react(emoji)}
                className={cn('grid h-10 w-10 place-items-center rounded-full text-xl disabled:opacity-50', active ? 'bg-emerald-pearl-pearl-white ring-2 ring-emerald-pearl-emerald-green' : 'hover:bg-emerald-pearl-pearl-white')}>{emoji}</button>
            )
          })}
        </div>
      )}
      <div className="mt-2 flex gap-1">
        {actions.map((action) => {
          const Icon = icons[action]
          const danger = action === 'delete'
          const label = action === 'pin' && message.pinned ? 'Unpin' : ACTION_COPY[action]
          const card = cn('flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[11px] font-medium disabled:opacity-50',
            danger ? 'border-emerald-pearl-alert-red/40 text-emerald-pearl-alert-red' : 'border-emerald-pearl-jade-mint/60 text-emerald-pearl-text-on-white')
          const inner = <><Icon className={cn('h-5 w-5', danger ? 'text-emerald-pearl-alert-red' : 'text-emerald-pearl-readable')} aria-hidden="true" />{label}</>
          if (action === 'report') {
            return <Link key={action} href={reportHref} data-log="chat.report" className={card}>{inner}</Link>
          }
          const run = action === 'quote' ? () => { onQuote(message.id); onClose() }
            : action === 'copy' ? copy
            : action === 'edit' ? () => { onEdit(message.id); onClose() }
            : action === 'delete' ? (broadcast && onDeleteBroadcast ? () => { onDeleteBroadcast(message.id); onClose() } : () => setConfirmingDelete(true))
            : () => void togglePin()
          return (
            <button key={action} type="button" disabled={busy && action !== 'quote' && action !== 'copy' && action !== 'edit'} data-log={`chat.${action}`} onClick={run} className={card}>{inner}</button>
          )
        })}
      </div>
    </div>
  )

  return (
    <>
      <div className="fixed inset-0 z-40" aria-hidden="true" onClick={onClose} />
      <div role="menu" aria-label="Message actions" style={style} className="fixed z-50 w-[300px] rounded-2xl border border-emerald-pearl-jade-mint/60 bg-white p-2 shadow-xl">
        {body}
      </div>
    </>
  )
}
