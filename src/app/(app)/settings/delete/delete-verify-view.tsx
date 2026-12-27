import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Sheet } from '@/components/sheet'
import { EpButton } from '@/components/emerald/controls'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EpList, EpSection } from '@/components/me-settings/ep-parts'
import { EP } from '@/components/emerald/styles'
import { DELETE_COPY as C, ME_COPY, PASSWORD_VERIFY_COPY as P } from '@/lib/format'
import { deleteGates, deleteWaitSeconds, type DeleteVerifyState } from '@/lib/delete-verify'
import type { DeleteOverview } from '@/lib/delete-overview'
import { resendLabel } from '@/lib/password-verify'
import { cn } from '@/lib/utils'
import { CodeBoxes } from '../password/password-verify-view'

export interface DeleteVerifyViewProps {
  phase: 'list' | 'flow'
  overview: DeleteOverview
  state: DeleteVerifyState
  maskedPhone: string
  now: number
  settingsHref: string
  onContinue: () => void
  onCancelList: () => void
  onSend: () => void
  onVerify: () => void
  onResend: () => void
  onCode: (value: string) => void
  onConfirm: (value: string) => void
  onRemove: () => void
  onCloseQuestion: () => void
  onBack: () => void
}

const num = (text: string, n: number): string => text.replace('{n}', String(n))

function Notice({ state }: { state: DeleteVerifyState }) {
  if (!state.problem) return null
  return <p role="alert" className={cn('border-l-[3px] border-emerald-pearl-deep-emerald bg-emerald-pearl-pearl-white px-[9px] py-2 text-sm font-semibold', EP.text.title)}>{state.problem.message}</p>
}

function Rows({ rows, logKey }: { rows: DeleteOverview['toCancel']; logKey: string }) {
  return (
    <div className="rounded-2xl bg-white px-4">
      <EpList split="full">
        {rows.map((row) => (
          <li key={row.id}>
            <Link href={row.path} data-log={logKey} className={cn('relative flex min-h-[56px] w-full items-center gap-3 py-2 text-left text-[17px]', EP.text.title)}>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{row.title}</span>
                {row.detail ? <span className={cn('block truncate text-[15px] font-normal', EP.text.secondary)}>{row.detail}</span> : null}
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />
            </Link>
          </li>
        ))}
      </EpList>
    </div>
  )
}

function ListPhase({ overview, notice, onContinue }: { overview: DeleteOverview; notice: string | null; onContinue: () => void }) {
  const kids = overview.children.length > 0
  const blocked = !overview.canDelete
  const shown = overview.toCancel.slice(0, 4)
  const more = overview.toCancel.length - shown.length
  const tail = overview.toCancel.length > 0 && overview.toSettle.length > 0 ? C.settleFirst
    : overview.toCancel.length > 0 ? C.cancelFirst
    : overview.toSettle.length > 0 ? C.payFirst
    : C.clean
  return (
    <div className="space-y-5">
      {notice && <p role="alert" className={cn('border-l-[3px] border-emerald-pearl-deep-emerald bg-emerald-pearl-pearl-white px-[9px] py-2 text-sm font-semibold', EP.text.title)}>{notice}</p>}
      <p className={cn('text-[15px]', EP.text.title)}>{kids ? C.introKids : C.introBare}</p>
      {kids && (
        <EpSection title={num(C.children, overview.children.length)}>
          <div className="rounded-2xl bg-white px-4">
            <EpList split="full">
              {overview.children.map((child) => (
                <li key={child.name} className={cn('flex min-h-[56px] items-center py-2 text-[17px]', EP.text.title)}>{child.name}</li>
              ))}
            </EpList>
          </div>
        </EpSection>
      )}
      {overview.toCancel.length > 0 && (
        <EpSection title={num(C.cancel, overview.toCancel.length)}>
          <Rows rows={shown} logKey="deleteAccount.openBooking" />
          {more > 0 && <Link href="/calendar" data-log="deleteAccount.more" className={cn('block pt-1.5 text-[15px] font-medium underline', EP.text.title)}>{num(C.moreInCalendar, more)}</Link>}
        </EpSection>
      )}
      {overview.toSettle.length > 0 && (
        <EpSection title={num(C.settle, overview.toSettle.length)}>
          <Rows rows={overview.toSettle} logKey="deleteAccount.openPayment" />
        </EpSection>
      )}
      <p className={cn('text-[15px]', EP.text.title)}>{blocked ? tail : C.clean}</p>
      <EpButton surface="sheet" variant="primary" size="question" disabled={!overview.canDelete} data-log="deleteAccount.continue" onClick={onContinue} className="w-full">{C.continue}</EpButton>
    </div>
  )
}

export function DeleteVerifyView(props: DeleteVerifyViewProps) {
  const { state, maskedPhone, now, overview } = props
  const g = deleteGates(state, now)
  const wait = deleteWaitSeconds(state, now)
  const kids = overview.children.length > 0
  if (props.phase === 'list') {
    return (
      <EmeraldPage title={ME_COPY.deleteAccount} tone="bar" back={<EpBarBack href={props.settingsHref} label={ME_COPY.settings} data-log="deleteAccount.back" />}>
        <ListPhase overview={overview} notice={state.problem?.field === 'stale' ? state.problem.message : null} onContinue={props.onContinue} />
      </EmeraldPage>
    )
  }
  const back = state.step === 'verify'
    ? <button type="button" aria-label={ME_COPY.deleteAccount} data-log="deleteAccount.back" onClick={props.onCancelList} disabled={state.busy !== null} className={EP.back}><span aria-hidden className="text-[22px] leading-none">‹</span></button>
    : <button type="button" aria-label={C.verifyTitle} data-log="deleteAccount.back" onClick={props.onBack} disabled={state.busy !== null} className={EP.back}><span aria-hidden className="text-[22px] leading-none">‹</span></button>
  const title = state.step === 'verify' ? C.verifyTitle : C.codeTitle
  return (
    <EmeraldPage title={title} size="default" titleSize="default" back={back}>
      {state.step === 'verify' && (
        <div className="space-y-3">
          <p className={cn('text-[15px]', EP.text.title)}>{C.verifyText.replace('{phone}', maskedPhone)}</p>
          <Notice state={state} />
          <EpButton surface="sheet" variant="primary" disabled={g.send} aria-busy={state.busy === 'send' || undefined} data-log="deleteAccount.send" onClick={props.onSend} className="w-full">{C.send}</EpButton>
          <div className="text-center">
            <button type="button" disabled={state.busy !== null} data-log="deleteAccount.cancel" onClick={props.onCancelList} className={cn('min-h-11 text-[15px] font-semibold underline', EP.text.title)}>{C.cancelAction}</button>
          </div>
        </div>
      )}
      {state.step === 'code' && (
        <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.verify) props.onVerify() }}>
          <p className={cn('text-[15px]', EP.text.title)}>{C.codeSubtitle.replace('{phone}', maskedPhone)}</p>
          <CodeBoxes code={state.code} onCode={props.onCode} invalid={state.problem?.field === 'code'} />
          <Notice state={state} />
          <EpButton type="submit" surface="sheet" variant="primary" disabled={g.verify} aria-busy={state.busy === 'verify' || undefined} data-log="deleteAccount.verify" className="w-full">{P.continue}</EpButton>
          <EpButton surface="sheet" variant="secondary" disabled={g.resend} aria-busy={state.busy === 'send' || undefined} data-log="deleteAccount.resend" onClick={props.onResend} className="w-full">{resendLabel(wait)}</EpButton>
        </form>
      )}
      <Sheet title={C.question} open={state.question} onClose={props.onCloseQuestion}>
        <div className="space-y-3">
          <p className={cn('text-[15px]', EP.text.title)}>{kids ? C.questionTextKids : C.questionText}</p>
          <form noValidate className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!g.remove) props.onRemove() }}>
            <div className="space-y-1.5">
              <label htmlFor="delete-confirm" className={cn('block text-sm font-bold', EP.text.title)}>{C.typeDelete}</label>
              <input id="delete-confirm" type="text" autoComplete="off" value={state.confirm} readOnly={state.busy !== null}
                aria-invalid={(state.problem?.field === 'confirm') || undefined} data-log="deleteAccount.confirm" onChange={(e) => props.onConfirm(e.target.value)} className={cn(EP.inputSheet, 'text-base')} />
              {state.confirm !== '' && state.confirm !== 'DELETE' && <p className={cn('text-[13px] font-medium', EP.text.secondary)}>{C.typeDeleteExact}</p>}
            </div>
            {state.problem?.field === 'confirm' && <Notice state={state} />}
            <div className="flex gap-2">
              <EpButton surface="sheet" variant="secondary" disabled={state.busy !== null} data-log="deleteAccount.questionCancel" onClick={props.onCloseQuestion} className="flex-1">{C.cancelAction}</EpButton>
              <EpButton type="submit" surface="sheet" variant="destructive" disabled={g.remove} aria-busy={state.busy === 'delete' || undefined} data-log="deleteAccount.remove" className="flex-1">{C.remove}</EpButton>
            </div>
          </form>
        </div>
      </Sheet>
    </EmeraldPage>
  )
}
