"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Ban, BellOff, ChevronRight, Flag, Pin } from 'lucide-react'
import { toast } from 'sonner'
import { EP, epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { blockThread, leaveThread, muteThread, pinThread, reportThread, setThreadShowName, unblockThread, unpinThread } from '@/api/sdk.gen'
import { ask } from '@/lib/client/ask'
import { CHAT_LABELS as L, CHAT_LIST_COPY, GROUP_NOTIFY_COPY as N, GROUP_REPORT_COPY as R, THREAD_INFO_COPY as C } from '@/lib/format'
import { isGroupMode } from '@/lib/group-mode'
import { stateLabel, type MuteChoice, type NotifyState } from '@/lib/group-notify'
import { cn } from '@/lib/utils'
import type { AdultControls, AdultScope } from '@/lib/adult-group-details'
import { AdultAddPeople, AdultLeave, AdultMembersAdmin, AdultPosting } from './adult-group-controls'

const rowBody = 'flex min-h-[53px] w-full items-center gap-3 py-2 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable'
const summaryRow = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3'
const summaryLabel = 'col-start-1 row-start-1'
const summaryValue = cn('col-start-1 row-start-2 text-[13px] font-normal', EP.text.secondary)
const summaryChevron = cn('col-start-2 row-span-2 row-start-1 self-center', EP.text.secondary)
const destructive = cn(epButton({ surface: 'sheet', variant: 'destructive' }), 'w-full')
const reportOutline = cn(epButton({ surface: 'sheet', variant: 'outline' }), 'w-full text-emerald-pearl-alert-red')

function Switch({ label, on, onChange, disabled, log, icon }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; log: string; icon?: React.ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} data-log={log}
      className={cn(rowBody, 'justify-between', EP.text.title)}>
      <span className="flex items-center gap-3">{icon}{label}</span>
      <span className={cn('relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors', on ? 'bg-emerald-pearl-emerald-green' : 'bg-emerald-pearl-jade-mint')} aria-hidden>
        <span className={cn('absolute top-0.5 h-[27px] w-[27px] rounded-full bg-emerald-pearl-pearl-white shadow-[0_1px_3px_rgb(24_59_48/0.25)] transition-all', on ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

export interface AdultSettings { scope: AdultScope; controls: AdultControls; members: { ref: string; label: string }[] }

export function ThreadSettings({ threadId, name, group, coach, muted, notify, muteChoice, showName, mode, pinned, canLeave, leaveReason, canBlock, iBlocked, canReport = false, adult = null, details = false, boundary }: {
  threadId: string; name: string; group: boolean; coach: boolean; muted: boolean; notify: NotifyState; muteChoice: MuteChoice | null; showName: boolean; mode: 'chat' | 'announcement' | null; pinned: boolean
  canLeave: boolean; leaveReason: string | null; canBlock: boolean; iBlocked: boolean; canReport?: boolean; adult?: AdultSettings | null; details?: boolean; boundary: string | null
}) {
  const session = { 'X-Page-Session': boundary }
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
  const item = EP.row
  const actions: React.ReactNode[] = []
  if (group && canReport) actions.push(<li key="report-group"><Link href={`/messages/${threadId}/settings/report`} prefetch={false} data-log="chatInfo.reportGroup" className={reportOutline}>{R.row}</Link></li>)
  if (adult) {
    if (adult.controls.leave) actions.push(<li key="leave"><AdultLeave scope={adult.scope} /></li>)
  } else if (group && canLeave) actions.push(<li key="leave"><button type="button" className={destructive} disabled={pending} data-log="chatInfo.leave"
    onClick={async () => { if (await ask(C.leaveConfirm, L.leave)) await run(() => send(leaveThread, { path: { threadId }, headers: session }), C.left, () => { router.push('/messages'); router.refresh() }) }}>{L.leave}</button></li>)
  else if (group && leaveReason) actions.push(<li key="leave" className={cn('py-3 text-sm', EP.text.secondary)}>{leaveReason}</li>)
  if (!group && canBlock) actions.push(iBlocked
    ? <li key="block"><button type="button" className={cn(epButton({ surface: 'sheet', variant: 'secondary' }), 'w-full gap-3')} disabled={pending} data-log="chatInfo.unblock" onClick={() => run(() => send(unblockThread, { path: { threadId }, headers: session }), C.unblocked)}><Ban className="h-5 w-5" aria-hidden />{L.unblock}</button></li>
    : <li key="block"><button type="button" className={cn(destructive, 'gap-3')} disabled={pending} data-log="chatInfo.block"
        onClick={async () => { if (await ask(C.blockConfirm.replace('{name}', name), L.block)) await run(() => send(blockThread, { path: { threadId }, headers: session }), CHAT_LIST_COPY.blocked) }}><Ban className="h-5 w-5" aria-hidden />{L.block}</button></li>)
  if (!group) actions.push(<li key="report"><button type="button" className={cn(destructive, 'gap-3')} disabled={pending} data-log="chatInfo.report"
    onClick={async () => { if (await ask(C.reportConfirm.replace('{name}', name), L.report)) await run(() => send(reportThread, { path: { threadId }, body: {}, headers: session }), CHAT_LIST_COPY.reported) }}><Flag className="h-5 w-5" aria-hidden />{L.report}</button></li>)
  const adminRows = adult && (adult.controls.posting || adult.controls.add || adult.controls.remove)
  const link = cn(rowBody, summaryRow, EP.text.title)
  return (
    <div>
      <ul>
        {!details && <li className={item}><Switch label={L.pinTop} icon={<Pin className="h-5 w-5" aria-hidden />} on={pinned} disabled={pending} log="chatInfo.pinTop" onChange={(v) => run(() => send(v ? pinThread : unpinThread, { path: { threadId }, headers: session }), v ? C.pinnedDone : C.unpinnedDone)} /></li>}
        {group
          ? (!details && <li className={item}><Link href={`/messages/${threadId}/info/notifications`} data-log="chatInfo.notifications" className={link}><span className={summaryLabel}>{N.title}</span><span className="contents"><span className={summaryValue}>{stateLabel(notify, muteChoice)}</span><ChevronRight className={cn('h-4 w-4', summaryChevron)} aria-hidden /></span></Link></li>)
          : <li className={item}><Switch label={L.mute} icon={<BellOff className="h-5 w-5" aria-hidden />} on={muted} disabled={pending} log="chatInfo.mute" onChange={(v) => run(() => send(muteThread, { path: { threadId }, body: { muted: v }, headers: session }), v ? CHAT_LIST_COPY.muted : CHAT_LIST_COPY.unmuted)} /></li>}
        {!details && group && coach && isGroupMode(mode) && <li className={item}><Link href={`/messages/${threadId}/info/posting`} prefetch={false} data-log="chatInfo.posting" className={link}><span className={summaryLabel}>{C.mode}</span><span className="contents"><span className={summaryValue}>{mode === 'announcement' ? C.modeOnlyMe : C.modeEveryone}</span><ChevronRight className={cn('h-4 w-4', summaryChevron)} aria-hidden /></span></Link></li>}
        {!details && group && !coach && <li className={item}><Switch label={L.showName} on={showName} disabled={pending} log="chatInfo.showName" onChange={(v) => run(() => send(setThreadShowName, { path: { threadId }, body: { show: v }, headers: session }), C.saved)} /></li>}
      </ul>
      {adult && adminRows && (
        <div className="divide-y divide-emerald-pearl-jade-mint/30 border-t border-emerald-pearl-jade-mint/30">
          {adult.controls.posting && (mode === 'chat' || mode === 'announcement') && <AdultPosting scope={adult.scope} mode={mode} />}
          {adult.controls.add && <AdultAddPeople scope={adult.scope} />}
          {adult.controls.remove && <AdultMembersAdmin scope={adult.scope} members={adult.members} />}
        </div>
      )}
      {actions.length > 0 && <ul className="mt-4 space-y-1">{actions}</ul>}
    </div>
  )
}
