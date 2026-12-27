import Link from 'next/link'
import { Check, ChevronRight, Clock, CreditCard, MapPin, Users } from 'lucide-react'
import { BallGlyph, RacketGlyph } from '@/components/session-kind-icon'
import { Avatar } from '@/components/avatar'
import { EpBack } from '@/components/emerald/controls'
import { EP, epButton } from '@/components/emerald/styles'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { SESSIONS_COPY as C, formatMoney, type Skill } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PastAttendance, type PastAttendancePlayer } from './past-attendance'
import { PastReceipts, type PastReceiptEntry } from './past-receipts'
import { PastSkillsNotes } from './past-skills-notes'
import { MessageGroupButton, MessagePlayerButton } from './message-session-buttons'

export interface PastOfferPlayer extends PastReceiptEntry, Omit<PastAttendancePlayer, 'absent' | 'ifAbsentText'> {
  playerId: string | null
  guardianName: string | null
  attendance: 'attended' | 'no_show' | null
  priceCents: number
  ifAbsentText: string | null
}

export interface PastOfferLesson {
  skills: Skill[]
  note: string | null
  noteMax: number | null | undefined
  mayEdit: boolean
  levels: { skill: Skill; tier: number | null }[]
}

const KIND_GLYPH = { private: RacketGlyph, group: Users, hitting: BallGlyph } as const
const KIND_TONE = { private: 'lesson', group: 'group', hitting: 'hitting' } as const

export function PastOfferDetail({ backHref, sessionId, kind, layout, title, day, time, mins, place, offeringId, editHref, oneToOne, receipts, totals, attendance, attendanceVersion, lesson, writePlayerIds, capacity, booked, playersLabel, showSkillsNotes }: {
  backHref: string
  sessionId: string
  kind: 'private' | 'group' | 'hitting'
  layout: 'class' | 'oneToOne' | 'hitting'
  title: string
  day: string
  time: string
  mins: number
  place: string | null
  offeringId: string
  editHref: string
  oneToOne: { playerId: string | null; playerName: string; photoUrl: string | null; priceCents: number; paid: boolean; prepaid: boolean } | null
  receipts: PastReceiptEntry[]
  totals: { label: string; cents: number }[]
  attendance: PastOfferPlayer[]
  attendanceVersion: string | null
  lesson: PastOfferLesson | null
  writePlayerIds: string[]
  capacity: number
  booked: number
  playersLabel: string
  showSkillsNotes: boolean
}) {
  const Glyph = KIND_GLYPH[kind]
  const tone = KIND_TONE[kind]
  const recorded = attendance.length > 0 && attendance.every((p) => p.attendance !== null)
  const came = attendance.filter((p) => p.attendance === 'attended').length
  const firstName = oneToOne ? (oneToOne.playerName.split(' ')[0] ?? oneToOne.playerName) : ''
  return (
    <div className="mx-auto max-w-md space-y-3 px-4 pb-8">
      <div className="flex items-center gap-3 pt-2">
        <EpBack href={backHref} label={C.title} />
        <h1 className="min-w-0 flex-1 text-2xl font-bold">{C.eventDetails}</h1>
        <Link href={editHref} className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-white px-4 text-sm font-semibold text-emerald-pearl-text-on-white shadow-sm">{C.edit}</Link>
      </div>
      <section aria-label={C.eventDetails} className={cn('space-y-2 rounded-2xl p-4', TYPE_FILL[tone])}>
        <p className={cn('flex items-center gap-1.5 text-sm font-semibold', TYPE_TEXT[tone])}>
          <Glyph aria-hidden className="h-4 w-4" />{day}
        </p>
        <h2 className={cn('text-[1.7rem] font-bold leading-tight', EP.text.title)}>{title}</h2>
        <p className="flex items-center gap-2 text-[0.95rem]">
          <Clock aria-hidden className={cn('h-4 w-4', EP.text.secondary)} />
          <span className={cn('font-semibold', EP.text.title)}>{time}</span>
          <span className={cn('rounded-full bg-white/70 px-2 py-0.5 text-xs font-semibold', TYPE_TEXT[tone])}>{C.minutes.replace('{n}', String(mins))}</span>
        </p>
        {place && (
          <>
            <div aria-hidden className={cn('border-t', EP.hairline)} />
            <p className={cn('flex items-center gap-2 text-[0.95rem]', EP.text.title)}>
              <MapPin aria-hidden className={cn('h-4 w-4', EP.text.secondary)} />{place}
            </p>
          </>
        )}
      </section>
      {oneToOne && (
        <section aria-label={C.details} className="space-y-3 rounded-2xl border border-emerald-pearl-jade-mint/30 bg-white p-4">
          <div className="flex items-center gap-3">
            <Avatar name={oneToOne.playerName} photoUrl={oneToOne.photoUrl} size={40} />
            <p>
              <span className={cn('block text-xs', EP.text.secondary)}>{C.player}</span>
              <span className={cn('block text-[0.95rem] font-semibold', EP.text.title)}>{oneToOne.playerName}</span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span aria-hidden className={cn('grid h-10 w-10 shrink-0 place-items-center', EP.text.secondary)}>
              <CreditCard className="h-5 w-5" />
            </span>
            <p className="min-w-0 flex-1">
              <span className={cn('block text-xs', EP.text.secondary)}>{C.payment}</span>
              <span className={cn('block text-[0.95rem] font-semibold', EP.text.title)}>{formatMoney(oneToOne.priceCents)}</span>
            </p>
            {oneToOne.paid
              ? <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F6EF] px-2.5 py-1 text-xs font-semibold text-emerald-pearl-emerald-green"><Check aria-hidden className="h-3.5 w-3.5" />{oneToOne.prepaid ? C.prepaid : C.paid}</span>
              : <span className="inline-flex items-center gap-1 rounded-full bg-[#FBF1DA] px-2.5 py-1 text-xs font-semibold text-[#8A5A00]"><Clock aria-hidden className="h-3.5 w-3.5" />{C.notPaid}</span>}
          </div>
        </section>
      )}
      {layout === 'class' && <MessageGroupButton offeringId={offeringId} />}
      {layout !== 'class' && oneToOne?.playerId && <MessagePlayerButton playerId={oneToOne.playerId} name={firstName} />}
      {showSkillsNotes && (
        <a href="#worked-on" className={cn(epButton({ surface: 'sheet', variant: 'primary' }), 'flex w-full')}>{C.editSkillsNotes}</a>
      )}
      <PastReceipts entries={receipts} totals={totals} />
      <PastAttendance sessionId={sessionId} version={attendanceVersion} players={attendance.map((p) => ({ bookingId: p.bookingId, playerId: p.playerId, playerName: p.playerName, photoUrl: p.photoUrl, absent: p.attendance === 'no_show', ifAbsentText: p.ifAbsentText }))} recorded={recorded} came={came} />
      {showSkillsNotes && (
        <PastSkillsNotes sessionId={sessionId} playerIds={writePlayerIds} shared={layout === 'class'}
          initialSkills={lesson?.skills ?? []} initialNote={lesson?.note ?? null} noteMax={lesson?.noteMax} mayEdit={lesson?.mayEdit ?? false}
          showLevels={layout === 'oneToOne'} levels={lesson?.levels ?? []} />
      )}
      <section aria-label={playersLabel} className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h2 className={cn('text-lg font-bold', EP.text.title)}>{playersLabel}</h2>
          <p className={cn('text-sm font-semibold text-emerald-pearl-emerald-green')}>{C.ofBooked.replace('{n}', String(booked)).replace('{m}', String(capacity))}</p>
        </div>
        {capacity > 0 && (
          <div className="flex gap-1" aria-hidden>
            {Array.from({ length: capacity }, (_, i) => (
              <span key={i} className={cn('h-1.5 min-w-0 flex-1 rounded-full', i < booked ? 'bg-emerald-pearl-emerald-green' : 'bg-emerald-pearl-pearl-white')} />
            ))}
          </div>
        )}
        <ul>
          {attendance.map((p) => {
            const body = (
              <>
                <Avatar name={p.playerName} photoUrl={p.photoUrl} size={36} />
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate text-[0.95rem] font-semibold', EP.text.title)}>{p.playerName}</span>
                  {p.guardianName && p.guardianName !== p.playerName && (
                    <span className={cn('block truncate text-sm', EP.text.secondary)}>{C.parentX.replace('{name}', p.guardianName)}</span>
                  )}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                  <span className={cn('whitespace-nowrap text-sm', EP.text.secondary)}>{p.paid ? C.paid : C.notPaid}</span>
                  {p.attendance === 'attended' && <span className={cn('whitespace-nowrap text-sm', EP.text.secondary)}>{C.came}</span>}
                  {p.attendance === 'no_show' && <span className={cn('whitespace-nowrap text-sm', EP.text.secondary)}>{C.absent}</span>}
                </span>
                <ChevronRight aria-hidden className={cn('h-5 w-5 shrink-0', EP.text.secondary)} />
              </>
            )
            const cls = 'flex min-h-[62px] w-full items-center gap-3 px-1 py-2 text-left'
            return (
              <li key={p.bookingId}>
                {p.playerId
                  ? <Link href={`/people/${p.playerId}?from=${encodeURIComponent(`${backHref}`)}`} className={cls}>{body}</Link>
                  : <span className={cls}>{body}</span>}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
