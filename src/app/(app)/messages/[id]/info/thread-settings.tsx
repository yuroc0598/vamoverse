"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Ban, BellOff, ChevronRight, Flag } from 'lucide-react'
import { toast } from 'sonner'
import { call } from '@/lib/client/api'
import { ask } from '@/lib/client/ask'
import { CHAT_LABELS as L, CHAT_LIST_COPY, GROUP_NOTIFY_COPY as N, THREAD_INFO_COPY as C } from '@/lib/format'
import { stateLabel, type MuteChoice, type NotifyState } from '@/lib/group-notify'
import { cn } from '@/lib/utils'

function Switch({ label, on, onChange, disabled, log, icon }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; log: string; icon?: React.ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} data-log={log}
      className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm font-medium hover:bg-gray-50">
      <span className="flex items-center gap-3">{icon}{label}</span>
      <span className={cn('relative h-7 w-12 shrink-0 rounded-full transition-colors', on ? 'bg-clay-500' : 'bg-gray-300')} aria-hidden>
        <span className={cn('absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all', on ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

export function ThreadSettings({ threadId, name, group, coach, muted, notify, muteChoice, showName, mode, canLeave, leaveReason, canBlock, iBlocked }: {
  threadId: string; name: string; group: boolean; coach: boolean; muted: boolean; notify: NotifyState; muteChoice: MuteChoice | null; showName: boolean; mode: 'chat' | 'announcement' | null
  canLeave: boolean; leaveReason: string | null; canBlock: boolean; iBlocked: boolean
}) {
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const run = async (job: () => Promise<unknown>, done: string | null, after?: () => void) => {
    setPending(true)
    try {
      await job()
      if (done) toast.success(done)
      if (after) after()
      else router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
    } finally {
      setPending(false)
    }
  }
  const row = 'flex min-h-12 w-full items-center px-4 py-2 text-left text-sm font-medium hover:bg-gray-50'
  const actions: React.ReactNode[] = []
  if (group && canLeave) actions.push(<li key="leave"><button type="button" className={cn(row, 'text-red-700')} disabled={pending} data-log="chatInfo.leave"
    onClick={async () => { if (await ask(C.leaveConfirm, L.leave)) await run(() => call('messages.leave', { threadId }), C.left, () => { router.push('/messages'); router.refresh() }) }}>{L.leave}</button></li>)
  else if (group && leaveReason) actions.push(<li key="leave" className="px-4 py-3 text-sm text-muted-foreground">{leaveReason}</li>)
  if (!group && canBlock) actions.push(iBlocked
    ? <li key="block"><button type="button" className={cn(row, 'gap-3')} disabled={pending} data-log="chatInfo.unblock" onClick={() => run(() => call('messages.unblock', { threadId }), C.unblocked)}><Ban className="h-5 w-5" aria-hidden />{L.unblock}</button></li>
    : <li key="block"><button type="button" className={cn(row, 'gap-3 text-red-700')} disabled={pending} data-log="chatInfo.block"
        onClick={async () => { if (await ask(C.blockConfirm.replace('{name}', name), L.block)) await run(() => call('messages.block', { threadId }), CHAT_LIST_COPY.blocked) }}><Ban className="h-5 w-5" aria-hidden />{L.block}</button></li>)
  if (!group) actions.push(<li key="report"><button type="button" className={cn(row, 'gap-3 text-red-700')} disabled={pending} data-log="chatInfo.report"
    onClick={async () => { if (await ask(C.reportConfirm.replace('{name}', name), L.report)) await run(() => call('messages.report', { threadId }), CHAT_LIST_COPY.reported) }}><Flag className="h-5 w-5" aria-hidden />{L.report}</button></li>)
  return (
    <div className="space-y-5">
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
        {group
          ? <li><Link href={`/messages/${threadId}/info/notifications`} data-log="chatInfo.notifications" className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-sm font-medium hover:bg-gray-50">{N.title}<span className="flex items-center gap-1 text-muted-foreground">{stateLabel(notify, muteChoice)}<ChevronRight className="h-4 w-4" aria-hidden /></span></Link></li>
          : <li><Switch label={L.mute} icon={<BellOff className="h-5 w-5" aria-hidden />} on={muted} disabled={pending} log="chatInfo.mute" onChange={(v) => run(() => call('messages.mute', { threadId, muted: v }), v ? CHAT_LIST_COPY.muted : CHAT_LIST_COPY.unmuted)} /></li>}
        {group && !coach && <li><Switch label={L.showName} on={showName} disabled={pending} log="chatInfo.showName" onChange={(v) => run(() => call('messages.setShowName', { threadId, show: v }), C.saved)} /></li>}
      </ul>
      {group && coach && mode && (
        <section aria-label={C.mode}>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{C.mode}</h2>
          <div className="grid grid-cols-2 gap-2">
            {(['chat', 'announcement'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mode === m} disabled={pending} data-log={`chatInfo.mode.${m}`}
                onClick={() => mode !== m && run(() => call('messages.setMode', { threadId, mode: m }), C.saved)}
                className={cn('min-h-11 rounded-xl border px-3 text-sm font-medium', mode === m ? 'border-clay-500 bg-clay-50 ring-1 ring-clay-500' : 'bg-white')}>{m === 'announcement' ? C.modeOnlyMe : C.modeEveryone}</button>
            ))}
          </div>
        </section>
      )}
      {actions.length > 0 && <ul className="divide-y overflow-hidden rounded-2xl border bg-white">{actions}</ul>}
    </div>
  )
}
