"use client"
import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Ban, Bell, BellOff, ChevronRight, Flag, MessageSquare, Pin, User, UserMinus, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { EP, epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { blockThread, muteThread, pinThread, setThreadShowName, unblockThread, unpinThread } from '@/api/sdk.gen'
import { ask } from '@/lib/client/ask'
import { EpSectionHeading } from '@/components/emerald/controls'
import { CHAT_LABELS as L, CHAT_LIST_COPY, CLASS_MEMBERS_COPY as M, GROUP_NOTIFY_COPY as N, GROUP_REPORT_COPY as R, THREAD_INFO_COPY as C } from '@/lib/format'
import { ChatModeControls } from './chat-mode-controls'
import type { ArchiveAfterWeeks } from '@/lib/date-chats'
import { isGroupMode } from '@/lib/group-mode'
import { stateLabel, type MuteChoice, type NotifyState } from '@/lib/group-notify'
import { cn } from '@/lib/utils'
import type { AdultControls, AdultScope } from '@/lib/adult-group-details'
import { AdultAddPeople, AdultLeave, AdultMembersAdmin, AdultPosting } from './adult-group-controls'

const rowBody = 'flex min-h-[53px] w-full items-center gap-3 py-2 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable'
const summaryRow = 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3'
const summaryLabel = 'col-start-1 row-start-1 leading-5'
const summaryValue = cn('col-start-1 row-start-2 text-[13px] font-normal leading-5', EP.text.secondary)
const summaryChevron = cn('col-start-2 row-span-2 row-start-1 self-center', EP.text.secondary)
const reportOutline = cn(epButton({ surface: 'sheet', variant: 'outline' }), 'w-full text-emerald-pearl-alert-red')

function Switch({ label, on, onChange, disabled, log, icon }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean; log: string; icon?: React.ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} data-log={log}
      className={cn(rowBody, 'justify-between', EP.text.title)}>
      <span className="flex items-center gap-3">{icon}{label}</span>
      <span className={cn('relative h-[31px] w-[51px] shrink-0 rounded-full transition-colors', on ? 'bg-[#4F7463]' : 'border border-[#61686B] bg-[#E4E8E6]')} aria-hidden>
        <span className={cn('absolute top-0.5 h-[27px] w-[27px] rounded-full bg-emerald-pearl-pearl-white shadow-[0_1px_3px_rgb(24_59_48/0.25)] transition-all', on ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

export interface AdultSettings { scope: AdultScope; controls: AdultControls; members: { ref: string; label: string }[] }

export function ThreadSettings({ threadId, name, group, coach, muted, notify, muteChoice, showName, mode, pinned, canBlock, iBlocked, canReport = false, adult = null, details = false, boundary, chatMode = null, archivedCount = 0, series = false, membersEditable = false }: {
  threadId: string; name: string; group: boolean; coach: boolean; muted: boolean; notify: NotifyState; muteChoice: MuteChoice | null; showName: boolean; mode: 'chat' | 'announcement' | null; pinned: boolean
  canBlock: boolean; iBlocked: boolean; canReport?: boolean; adult?: AdultSettings | null; details?: boolean; boundary: string | null
  chatMode?: { chat: 'one' | 'dates'; archiveAfterWeeks: ArchiveAfterWeeks; offeringId: string } | null; archivedCount?: number; series?: boolean; membersEditable?: boolean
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
  }
  if (!group && canBlock) actions.push(iBlocked
    ? <li key="block" className={item}><button type="button" className={cn(rowBody, EP.text.title)} disabled={pending} data-log="chatInfo.unblock" onClick={async () => { if (await ask(C.unblockConfirm, L.unblock, C.unblockTitle.replace('{name}', name))) await run(() => send(unblockThread, { path: { threadId }, headers: session }), C.unblocked) }}><Ban className="h-5 w-5" aria-hidden />{L.unblock}</button></li>
    : <li key="block" className={item}><button type="button" className={cn(rowBody, 'text-emerald-pearl-alert-red')} disabled={pending} data-log="chatInfo.block"
        onClick={async () => { if (await ask(C.blockConfirmThread, L.block, C.blockTitle.replace('{name}', name), 'danger')) await run(() => send(blockThread, { path: { threadId }, headers: session }), CHAT_LIST_COPY.blocked) }}><Ban className="h-5 w-5" aria-hidden />{L.block}</button></li>)
  if (!group) actions.push(<li key="report" className={item}><Link href={`/messages/${threadId}/report`} prefetch={false} data-log="chatInfo.report" className={cn(rowBody, 'text-emerald-pearl-alert-red')}><Flag className="h-5 w-5" aria-hidden />{L.report}</Link></li>)
  const adminRows = adult && (adult.controls.posting || adult.controls.add || adult.controls.remove)
  const link = cn(rowBody, summaryRow, EP.text.title)
  return (
    <div>
      <ul>
        {!details && group && coach && <li><EpSectionHeading>Just for you</EpSectionHeading></li>}
        {!details && <li className={item}><Switch label={L.pinTop} icon={<Pin className="h-5 w-5" aria-hidden />} on={pinned} disabled={pending} log="chatInfo.pinTop" onChange={(v) => run(() => send(v ? pinThread : unpinThread, { path: { threadId }, headers: session }), v ? C.pinnedDone : C.unpinnedDone)} /></li>}
        {group
          ? (!details && <li className={item}><Link href={`/messages/${threadId}/info/notifications`} data-log="chatInfo.notifications" className={cn(link, 'min-h-[62px] content-center gap-y-0')}><span className={cn(summaryLabel, 'flex items-center gap-3')}><Bell className="h-5 w-5" aria-hidden />{N.title}</span><span className="contents"><span className={cn(summaryValue, 'pl-8')}>{stateLabel(notify, muteChoice)}</span><ChevronRight className={cn('h-4 w-4', summaryChevron)} aria-hidden /></span></Link></li>)
          : <li className={item}><Switch label={L.mute} icon={<BellOff className="h-5 w-5" aria-hidden />} on={muted} disabled={pending} log="chatInfo.mute" onChange={(v) => run(() => send(muteThread, { path: { threadId }, body: { muted: v }, headers: session }), v ? CHAT_LIST_COPY.muted : CHAT_LIST_COPY.unmuted)} /></li>}
        {!details && group && coach && <li><EpSectionHeading>For the whole group</EpSectionHeading></li>}
        {!details && membersEditable && <li className={item}><Link href={`/messages/${threadId}/settings/members/add`} prefetch={false} data-log="chatInfo.addPeople" className={cn(rowBody, 'justify-between', EP.text.title)}><span className="flex items-center gap-3"><UserPlus className="h-5 w-5" aria-hidden />{M.addPeople}</span><ChevronRight className="h-4 w-4 shrink-0 text-emerald-pearl-readable" aria-hidden /></Link></li>}
        {!details && membersEditable && <li className={item}><Link href={`/messages/${threadId}/settings/members/remove`} prefetch={false} data-log="chatInfo.removePeople" className={cn(rowBody, 'justify-between', EP.text.title)}><span className="flex items-center gap-3"><UserMinus className="h-5 w-5" aria-hidden />{M.removePeople}</span><ChevronRight className="h-4 w-4 shrink-0 text-emerald-pearl-readable" aria-hidden /></Link></li>}
        {!details && group && coach && isGroupMode(mode) && <li className={item}><Link href={`/messages/${threadId}/info/posting`} prefetch={false} data-log="chatInfo.posting" className={cn(link, 'min-h-[62px] content-center gap-y-0')}><span className={cn(summaryLabel, 'flex items-center gap-3')}><MessageSquare className="h-5 w-5" aria-hidden />{C.mode}</span><span className="contents"><span className={cn(summaryValue, 'pl-8')}>{mode === 'announcement' ? C.modeOnlyMe : C.modeEveryone}</span><ChevronRight className={cn('h-4 w-4', summaryChevron)} aria-hidden /></span></Link></li>}
        {!details && group && !coach && <li className={item}><Switch label={L.showName} icon={<User className="h-5 w-5" aria-hidden />} on={showName} disabled={pending} log="chatInfo.showName" onChange={(v) => { if (v) void (async () => { if (await ask(C.showNameAsk, L.show, C.showNameTitle)) await run(() => send(setThreadShowName, { path: { threadId }, body: { show: true }, headers: session }), C.saved) })(); else void run(() => send(setThreadShowName, { path: { threadId }, body: { show: false }, headers: session }), C.saved) }} /></li>}
      </ul>
      {adult && adminRows && (
        <div className="divide-y divide-emerald-pearl-jade-mint/30 border-t border-emerald-pearl-jade-mint/30">
          {adult.controls.posting && (mode === 'chat' || mode === 'announcement') && <AdultPosting scope={adult.scope} mode={mode} />}
          {adult.controls.add && <AdultAddPeople scope={adult.scope} />}
          {adult.controls.remove && <AdultMembersAdmin scope={adult.scope} members={adult.members} />}
        </div>
      )}
      {actions.length > 0 && <ul className="mt-4 space-y-1">{actions}</ul>}
      {!details && group && chatMode && <div className="mt-2"><ChatModeControls offeringId={chatMode.offeringId} chat={chatMode.chat} archiveAfterWeeks={chatMode.archiveAfterWeeks} boundary={boundary} /></div>}
      {!details && group && series && archivedCount > 0 && (
        <Link href={`/messages/${threadId}/dates/archived`} data-log="chatInfo.archived" className={cn(link, 'mt-2 border-t border-emerald-pearl-jade-mint/30')}>
          <span className={summaryLabel}>Archived chats</span>
          <span className="contents"><span className={summaryValue}>{archivedCount}</span><ChevronRight className={cn('h-4 w-4', summaryChevron)} aria-hidden /></span>
        </Link>
      )}
    </div>
  )
}
