"use client"
import { useEffect, useState, Fragment, type ComponentType } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Calendar, CalendarClock, CreditCard, Mail, MapPin, Tent, Trophy, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { send } from '@/lib/client/actions'
import { askForLevel } from '@/lib/client/level-missing'
import { TYPE_TEXT } from '@/lib/calendar-type-color'
import { acceptInvite, cancelBooking, declineInvite } from '@/api/sdk.gen'
import { inviteFirstName, invitePayPath, performInviteButton, type InviteButtonKey, type InviteCard } from '@/lib/invite-card'
import { inviteCancelBody, inviteCancelTitle, inviteCardView, inviteDeclineSession, inviteDeclineTitle, inviteDeclineTold, inviteKindTone, type InviteButton } from '@/lib/invite-card-view'
import { MoveAnswerBox } from '@/components/chat/move-card'
import { InviteAcceptSheet, inviteOpensSheet, toSheetInvite } from '@/components/invite-sheet'
import { cn } from '@/lib/utils'

const KIND_ICON = { lesson: RacketGlyph, group: Users, hitting: BallGlyph, camp: Tent, tournament: Trophy } satisfies Record<InviteCard['kind'], ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>>

export function InviteDeclineQuestion({ title, sessionLine, toldLine, busy, notice, onConfirm, onBack }: {
  title: string
  sessionLine: string
  toldLine: string
  busy: boolean
  notice: string | null
  onConfirm: () => void
  onBack: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6" role="dialog" aria-modal="true" aria-label={title} onClick={onBack}>
      <div className="w-full max-w-[340px] rounded-[16px] bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-[17px] font-bold text-[#1D2124]">{title}</h3>
        <p className="mt-1 text-[14px] text-[#1D2124]">{sessionLine}</p>
        <p className="mt-0.5 text-[14px] text-[#61686B]">{toldLine}</p>
        {notice && <p role="alert" className="mt-2 rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
        <div className="mt-3 space-y-2">
          <button type="button" disabled={busy} onClick={onConfirm} data-log="chat.inviteDeclineConfirm" className={cn('flex h-12 w-full items-center justify-center rounded-[12px] border border-[#CCDCD3] bg-white text-[15px] font-semibold text-[#A7202D]', busy && 'opacity-60')}>Decline</button>
          <button type="button" disabled={busy} onClick={onBack} className="flex h-12 w-full items-center justify-center rounded-[12px] border border-[#CCDCD3] bg-white text-[15px] font-semibold text-[#335746]">Back</button>
        </div>
      </div>
    </div>
  )
}

export function InviteCancelQuestion({ title, body, backLabel, busy, notice, onConfirm, onBack }: {
  title: string
  body: string
  backLabel: string
  busy: boolean
  notice: string | null
  onConfirm: () => void
  onBack: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-6" role="dialog" aria-modal="true" aria-label={title} onClick={onBack}>
      <div className="w-full max-w-[340px] rounded-[16px] bg-white p-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-[17px] font-bold text-[#1D2124]">{title}</h3>
        <p className="mt-1 text-[14px] text-[#61686B]">{body}</p>
        {notice && <p role="alert" className="mt-2 rounded-[8px] bg-[#FFF1CF] px-2 py-1 text-[13px] font-medium text-[#5A3A00]">{notice}</p>}
        <div className="mt-3 space-y-2">
          <button type="button" disabled={busy} onClick={onConfirm} data-log="chat.inviteCancelConfirm" className={cn('flex h-12 w-full items-center justify-center rounded-[12px] border border-[#CCDCD3] bg-white text-[15px] font-semibold text-[#A7202D]', busy && 'opacity-60')}>Cancel invite</button>
          <button type="button" disabled={busy} onClick={onBack} className="flex h-12 w-full items-center justify-center rounded-[12px] border border-[#CCDCD3] bg-white text-[15px] font-semibold text-[#335746]">{backLabel}</button>
        </div>
      </div>
    </div>
  )
}

export function InviteCard({ invite: initial, isCoach, timeZone, viewInvitePath, peerName = null, onChanged }: {
  invite: InviteCard
  isCoach: boolean
  timeZone: string
  viewInvitePath: string | null
  peerName?: string | null
  onChanged?: () => void
}) {
  const router = useRouter()
  const [shown, setShown] = useState(initial)
  const [busy, setBusy] = useState<InviteButtonKey | null>(null)
  const [question, setQuestion] = useState<'decline' | 'cancel' | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  useEffect(() => { setShown(initial) }, [initial])
  const view = inviteCardView(shown, { isCoach, timeZone }, undefined, { peerName })
  const peerFirst = peerName ? inviteFirstName(peerName) : (shown.forPlayer?.name ? inviteFirstName(shown.forPlayer.name) : 'them')
  const bookingId = shown.inviteId
  const sheetEligible = inviteOpensSheet(shown.kind, shown.priceCents, shown.days?.length ?? 1)

  const run = async (key: InviteButtonKey) => {
    if (busy || !bookingId) return
    setBusy(key)
    try {
      const result = await performInviteButton(key, viewInvitePath, {
        accept: () => send(acceptInvite, { path: { bookingId }, body: {} }),
        decline: () => send(declineInvite, { path: { bookingId }, body: {} }),
        cancel: () => send(cancelBooking, { path: { bookingId }, body: {} }),
        push: (path) => router.push(path),
      }, invitePayPath(shown.kind, bookingId, viewInvitePath), shown.priceCents)
      if (result.status === 'accepted') {
        if (result.checkout) {
          window.location.assign(result.checkout)
        } else {
          onChanged?.()
          router.refresh()
        }
      } else if (result.status === 'posted') {
        setQuestion(null)
        onChanged?.()
        router.refresh()
      }
    } catch (error) {
      if (askForLevel(error)) return
      toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      setQuestion(null)
      onChanged?.()
      router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const TitleIcon = KIND_ICON[shown.kind]
  const rows = [
    { icon: Calendar, label: 'DATE · TIME', value: view.when },
    { icon: MapPin, label: 'LOCATION', value: view.place },
  ]
  const visible = view.buttons.filter((b) => b.key !== 'viewInvite' || viewInvitePath)
  return (
    <div className="w-[274px] max-w-full rounded-[16px] border-[1.5px] bg-white" style={{ borderColor: view.band.color }}>
      <div className="flex items-center gap-2 rounded-t-[14px] px-[14px] py-[9px] text-[14px] font-bold text-white" style={{ backgroundColor: view.band.color }}>
        <Mail className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{view.band.text}</span>
        <span>{view.band.kindWord}</span>
      </div>
      <p className="flex items-start gap-2.5 px-3 pb-1 pt-2.5 text-[16px] font-bold leading-snug text-[#1D2124]">
        <TitleIcon className={cn('mt-[3px] h-[18px] w-[18px] shrink-0', TYPE_TEXT[inviteKindTone(shown.kind)])} aria-hidden />
        <span>{view.title}</span>
      </p>
      {!view.bare && (
      <>
      <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
      <div>
        {rows.map((row, i) => (
          <Fragment key={row.label}>
            {i > 0 && <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />}
            <div className="flex items-start gap-2.5 px-3 py-2">
              <row.icon className="mt-[2px] h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
              <p className="min-w-0">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#61686B]">{row.label}</span>
                <span className="block text-[14.5px] text-[#1D2124]">{row.value}</span>
              </p>
            </div>
          </Fragment>
        ))}
        <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
        <div className="flex items-center gap-2.5 px-3 py-2">
          <CreditCard className="h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
          <span className="min-w-0 flex-1 text-[11px] font-semibold uppercase tracking-wide text-[#61686B]">PRICE</span>
          {view.priceBox
            ? <span className="inline-block rounded-[8px] bg-[#E8F6EF] px-1.5 py-0.5 text-[16px] font-bold text-[#1D2124]">{view.price}</span>
            : <span className="text-[16px] font-bold" style={{ color: view.band.color }}>{view.price}</span>}
        </div>
      </div>
      </>
      )}
      <div className="space-y-2 px-3 py-2.5">
        {view.need && (
          <div className="flex items-start gap-2">
            <CalendarClock className="mt-[1px] h-5 w-5 shrink-0 text-[#1D2124]" aria-hidden />
            <p className="min-w-0">
              <span className="block text-[15px] font-bold leading-snug text-[#1D2124]">{view.need.title}</span>
              <span className="block text-[13px] leading-snug text-[#3C4448]">{view.need.detail}</span>
            </p>
          </div>
        )}
        {view.answers.map((line, i) => <MoveAnswerBox key={i} tone={line.tone} title={line.title} detail={line.detail} />)}
        {visible.length > 0 && (
          <div className="border-t border-[#E3EBE6] pt-3">
            <div className="flex gap-2">
              {visible.map((button: InviteButton) => {
                if (button.key === 'viewInvite' && viewInvitePath) {
                  return <Link key={button.key} href={viewInvitePath} data-log="chat.inviteView" className="inline-flex h-11 w-full items-center justify-center rounded-full bg-[#426D57] text-[14px] font-semibold text-white">{button.label}</Link>
                }
                if (button.danger) {
                  return <button key={button.key} type="button" disabled={busy !== null} onClick={() => setQuestion('cancel')} data-log="chat.inviteCancel" className={cn('flex h-11 w-full items-center justify-center text-[14px] font-semibold text-[#A7202D]', busy !== null && 'opacity-60')}>{button.label}</button>
                }
                if (button.key === 'decline') {
                  const single = visible.length === 1
                  return <button key={button.key} type="button" disabled={busy !== null} onClick={() => setQuestion('decline')} data-log="chat.inviteDecline" className={cn('inline-flex h-11 items-center rounded-full border border-[#CCDCD3] bg-white text-[14px] font-semibold text-[#1D2124]', single ? 'w-full justify-center' : 'flex-1 justify-center', busy !== null && 'opacity-60')}>{button.label}</button>
                }
                const single = visible.length === 1
                return <button key={button.key} type="button" disabled={busy !== null || !bookingId} onClick={() => (button.key === 'accept' && sheetEligible ? setSheetOpen(true) : void run(button.key))} data-log="chat.inviteAccept" className={cn('inline-flex h-11 items-center justify-center rounded-full bg-[#426D57] text-[14px] font-semibold text-white', single ? 'w-full' : 'px-5', (busy !== null || !bookingId) && 'opacity-60')}>{button.label}</button>
              })}
            </div>
          </div>
        )}
      </div>
      {question === 'decline' && (
        <InviteDeclineQuestion title={inviteDeclineTitle(shown)} sessionLine={inviteDeclineSession(shown)} toldLine={inviteDeclineTold(shown)}
          busy={busy !== null} notice={null} onConfirm={() => void run('decline')} onBack={() => { if (!busy) { setQuestion(null) } }} />
      )}
      {question === 'cancel' && (
        <InviteCancelQuestion title={inviteCancelTitle(peerFirst)} body={inviteCancelBody(shown, peerFirst)} backLabel="Keep invite"
          busy={busy !== null} notice={null} onConfirm={() => void run('cancel')} onBack={() => { if (!busy) { setQuestion(null) } }} />
      )}
      {sheetOpen && sheetEligible && (
        <InviteAcceptSheet invite={toSheetInvite(shown)} onClose={() => { setSheetOpen(false); onChanged?.(); router.refresh() }} />
      )}
    </div>
  )
}
