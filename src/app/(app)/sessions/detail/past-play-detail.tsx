import { Check, Clock, CreditCard, MapPin, User, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { SESSIONS_COPY as C, PAY_COPY, PROGRESS_COPY, formatMoney, type Skill } from '@/lib/format'
import { hubWhen } from '@/lib/sessions-hub'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import type { BookingDetail } from '@/api/types.gen'
import { MessageCoachButton } from './message-coach-button'

const KIND_GLYPH = { private: RacketGlyph, semi_private: Users, group: Users, hitting: BallGlyph } as const
const KIND_TONE = { private: 'lesson', semi_private: 'group', group: 'group', hitting: 'hitting' } as const

export function PastPlayDetail({ detail, backHref, lesson, showLesson }: { detail: BookingDetail; backHref: string; lesson: { skills: Skill[]; note: string | null } | null; showLesson: boolean }) {
  const session = detail.session
  const Glyph = KIND_GLYPH[session.kind]
  const tone = KIND_TONE[session.kind]
  const day = formatDateTime(session.startsAt, session.timezone, { weekday: 'short', month: 'short', day: 'numeric', hour: undefined, minute: undefined })
  const time = hubWhen(session.startsAt, session.endsAt, session.timezone).split('·')[1].trim()
  const mins = Math.max(1, Math.round((new Date(session.endsAt).getTime() - new Date(session.startsAt).getTime()) / 60000))
  const paid = detail.booking.paymentStatus === 'paid' || detail.booking.paymentStatus === 'paid_external'
  const reviewHeld = detail.paymentReview?.status === 'pending'
  const moved = detail.paymentReview?.transferred === true || detail.booking.paymentStatus === 'paid_external'
  const firstName = session.providerName.split(' ')[0] ?? session.providerName
  return (
    <div className="mx-auto max-w-md space-y-3 px-4 pb-8">
      <div className="flex items-center gap-3 pt-2">
        <EpBack href={backHref} label={C.title} className="border-emerald-pearl-jade-mint/30 text-emerald-pearl-text-on-white" />
        <h1 className="text-2xl font-bold">{C.eventDetails}</h1>
      </div>
      <section aria-label={C.eventDetails} className={cn('space-y-2 rounded-2xl p-4', TYPE_FILL[tone])}>
        <p className={cn('flex items-center gap-1.5 text-sm font-semibold', TYPE_TEXT[tone])}>
          <Glyph aria-hidden className="h-4 w-4" />{day}
        </p>
        <h2 className={cn('text-[1.7rem] font-bold leading-tight', EP.text.title)}>{session.title}</h2>
        <p className="flex items-center gap-2 text-[0.95rem]">
          <Clock aria-hidden className={cn('h-4 w-4', EP.text.secondary)} />
          <span className={cn('font-semibold', EP.text.title)}>{time}</span>
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', TYPE_FILL[tone], TYPE_TEXT[tone])}>{C.minutes.replace('{n}', String(mins))}</span>
        </p>
        {session.locationName && (
          <>
            <div aria-hidden className={cn('border-t', EP.hairline)} />
            <p className={cn('flex items-center gap-2 text-[0.95rem]', EP.text.title)}>
              <MapPin aria-hidden className={cn('h-4 w-4', EP.text.secondary)} />{session.locationName}
            </p>
          </>
        )}
      </section>
      <section aria-label={C.details} className="space-y-3 rounded-2xl border border-emerald-pearl-jade-mint/30 bg-white p-4">
        <div className="flex items-center gap-3">
          <Avatar name={session.providerName} photoUrl={detail.coachPhoto} size={40} />
          <p>
            <span className={cn('block text-xs', EP.text.secondary)}>{C.with}</span>
            <span className={cn('block text-[0.95rem] font-semibold', EP.text.title)}>{session.providerName}</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span aria-hidden className={cn('grid h-10 w-10 shrink-0 place-items-center', EP.text.secondary)}>
            <User className="h-5 w-5" />
          </span>
          <p>
            <span className={cn('block text-xs', EP.text.secondary)}>{C.player}</span>
            <span className={cn('block text-[0.95rem] font-semibold', EP.text.title)}>{detail.playerName}</span>
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span aria-hidden className={cn('grid h-10 w-10 shrink-0 place-items-center', EP.text.secondary)}>
            <CreditCard className="h-5 w-5" />
          </span>
          <p className="min-w-0 flex-1">
            <span className={cn('block text-xs', EP.text.secondary)}>{C.price}</span>
            <span className={cn('block text-[0.95rem] font-semibold', EP.text.title)}>{formatMoney(detail.booking.priceCents)}</span>
          </p>
          {paid
            ? <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F6EF] px-2.5 py-1 text-xs font-semibold text-emerald-pearl-emerald-green"><Check aria-hidden className="h-3.5 w-3.5" />{C.paid}</span>
            : detail.booking.paymentStatus === 'due' ? <span className={cn('text-xs font-semibold', EP.text.secondary)}>{C.notPaid}</span> : null}
        </div>
        {reviewHeld && <p className={cn('text-sm', EP.text.secondary)}>{moved ? PAY_COPY.paymentReviewTransferredDetail : PAY_COPY.paymentHeldDetail}</p>}
      </section>
      <MessageCoachButton providerId={session.providerId} name={firstName} />
      {showLesson && (
        <div className="space-y-3">
          <section aria-label={C.workedOn} className="space-y-2">
            <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.workedOn}</h2>
            {(lesson?.skills ?? []).length ? (
              <div className="flex flex-wrap gap-2">
                {lesson!.skills.map((s) => (
                  <span key={s} className="inline-flex min-h-11 items-center rounded-[10px] bg-emerald-pearl-emerald-green px-4 text-sm font-semibold text-white">{PROGRESS_COPY.skills[s]}</span>
                ))}
              </div>
            ) : (
              <p className={cn('text-sm', EP.text.secondary)}>{C.noSkillsRecorded}</p>
            )}
          </section>
          <section aria-label={C.notes} className="space-y-2">
            <h2 className={cn('text-xs font-bold uppercase tracking-wide', EP.text.secondary)}>{C.notes}</h2>
            {lesson?.note ? (
              <p className={cn('text-[0.95rem]', EP.text.title)}>{lesson.note}</p>
            ) : (
              <p className={cn('text-sm', EP.text.secondary)}>{C.noNotesRecorded}</p>
            )}
          </section>
        </div>
      )}
      <p className={cn('text-sm', EP.text.secondary)}>{C.completed}</p>
    </div>
  )
}
