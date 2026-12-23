"use client"
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { EP, epButton } from '@/components/emerald/styles'
import { send } from '@/lib/client/actions'
import { reportThreadGroup } from '@/api/sdk.gen'
import { newId } from '@/lib/client/activity'
import { GROUP_REPORT_COPY as C } from '@/lib/format'
import {
  canSendGroupReport,
  createViewGate,
  GROUP_REPORT_REASONS,
  groupReportLocked,
  groupReportReducer,
  initialGroupReportState,
  settleGroupReport,
  type GroupReportNotice,
  type GroupReportReason,
} from '@/lib/group-report'
import { cn } from '@/lib/utils'

const rowBody = 'flex min-h-[53px] w-full items-center py-2 text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green disabled:text-emerald-pearl-readable'

const NOTICE: Record<GroupReportNotice, string> = { retryable: C.retryable, refused: C.failed, unknown: C.unknown }

export function ReportConfirmDialog({ sending, onConfirm, onBack }: { sending: boolean; onConfirm: () => void; onBack: () => void }) {
  const keys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      onBack()
      return
    }
    if (event.key !== 'Tab') return
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
  return (
    <div className={EP.confirm.scrim} onKeyDown={keys} onClick={(event) => { if (event.target === event.currentTarget) onBack() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="group-report-title" aria-describedby="group-report-body" className={EP.confirm.surface}>
        <h2 id="group-report-title" className={cn('text-base font-bold', EP.text.title)}>{C.confirmTitle}</h2>
        <p id="group-report-body" className={cn('mt-2 text-sm', EP.text.secondary)}>{C.confirmBody}</p>
        <div className={EP.confirm.actions}>
          <button type="button" className={epButton({ surface: 'sheet', variant: 'destructiveFilled' })} disabled={sending} data-log="groupReport.confirm" onClick={onConfirm}>{C.confirm}</button>
          <button type="button" autoFocus className={epButton({ surface: 'sheet', variant: 'cancel' })} disabled={sending} data-log="groupReport.back" onClick={onBack}>{C.back}</button>
        </div>
      </div>
    </div>
  )
}

export function ReportReasons({ viewer, threadId, settingsHref, verifiedBy }: { viewer: string; threadId: string; settingsHref: string; verifiedBy: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const [gate] = useState(createViewGate)
  const [state, dispatch] = useReducer(groupReportReducer, initialGroupReportState)
  const rows = useRef<Partial<Record<GroupReportReason, HTMLButtonElement | null>>>({})
  const inFlight = useRef(false)
  const wasConfirming = useRef(false)

  useLayoutEffect(() => {
    gate.advance()
    return () => gate.advance()
  }, [gate, pathname, viewer, threadId])

  useEffect(() => {
    dispatch({ type: 'verified' })
  }, [verifiedBy])

  useEffect(() => {
    if (wasConfirming.current && !state.confirming && !state.done && state.returnTo) rows.current[state.returnTo]?.focus()
    wasConfirming.current = state.confirming
  }, [state.confirming, state.done, state.returnTo])

  const back = () => dispatch({ type: 'back' })

  const confirm = async () => {
    if (inFlight.current || !canSendGroupReport(state) || state.reason === null) return
    inFlight.current = true
    const current = gate.capture()
    dispatch({ type: 'send' })
    await settleGroupReport((input) => send(reportThreadGroup, { path: { threadId: input.threadId }, body: { reason: input.reason } }, newId()), threadId, state.reason, current, {
      result: (outcome) => dispatch({ type: 'result', outcome }),
      toast: () => toast.success(C.saved),
      push: () => router.push(settingsHref),
      refresh: () => router.refresh(),
    })
    inFlight.current = false
  }

  const locked = groupReportLocked(state) || state.sending
  return (
    <div>
      <ul>
        {GROUP_REPORT_REASONS.map((reason) => (
          <li key={reason} className={EP.row}>
            <button type="button" ref={(node) => { rows.current[reason] = node }} className={cn(rowBody, EP.text.title)} disabled={locked}
              data-log={`groupReport.reason.${reason}`} onClick={() => dispatch({ type: 'choose', reason })}>{C.reasons[reason]}</button>
          </li>
        ))}
      </ul>
      {state.notice && <p role="alert" className={cn('mt-4 text-sm', EP.text.danger)}>{NOTICE[state.notice]}</p>}
      {state.notice === 'unknown' && (
        <Link href={settingsHref} prefetch={false} data-log="groupReport.toSettings" className={cn(epButton({ surface: 'sheet', variant: 'outline' }), 'mt-3 w-full')}>{C.toSettings}</Link>
      )}
      {state.confirming && <ReportConfirmDialog sending={state.sending} onConfirm={confirm} onBack={back} />}
    </div>
  )
}
