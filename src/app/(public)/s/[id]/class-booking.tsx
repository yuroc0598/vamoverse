"use client"
import { useState } from 'react'
import { Check } from 'lucide-react'
import type { HowToPay, PayOption, SeriesSession, SessionWithOptions } from '@/api/types.gen'
import type { PayMethod } from '@/lib/pay-methods'
import { seatsLabel } from '@/lib/format'
import { BookPanel } from './book-panel'
import type { AskToJoinPanelProps } from '@/components/ask-to-join'
import { classHeader, justLine, levelLabel, repeatUntilDate, weeklyPlanRows, weeklySentence } from './which-date'
import { WhichDateButtons } from './which-date-buttons'
import { cn } from '@/lib/utils'

export function ClassBooking({ session, sessions, pickedId, weekly, pattern, signedIn, family, picked, credits, full, payOptions, suggestedMethod, noun, perLesson, query, ask, dateNotes, sessionHow, invites, nowMs }: {
  session: SessionWithOptions
  sessions: SeriesSession[]
  pickedId: string
  weekly: boolean
  pattern: { weekday: number; startTime: string } | null
  signedIn: boolean
  family: { id: string; name: string; junior: boolean; needsRatingOrTier: boolean; needsApproval: boolean; blocked: string | null; note: string | null }[]
  picked: string[]
  credits: number
  full: boolean
  payOptions: PayOption[]
  suggestedMethod: PayMethod | null
  noun: string
  perLesson: boolean
  query: { players?: string; from?: string; for?: string }
  ask: AskToJoinPanelProps | null
  dateNotes?: Record<string, { grey: boolean; note: string | null }>
  sessionHow: HowToPay | null
  invites: { playerId: string; line: string; inviteLink: string }[]
  nowMs: number | null
}) {
  const [mode, setMode] = useState<'once' | 'weekly'>('once')
  const [step, setStep] = useState<'who' | 'check' | 'pay'>('who')
  const first = step === 'who'
  const showPlan = weekly && !full
  const untilDate = showPlan ? repeatUntilDate(sessions, pickedId, session.timezone) : null
  const rows = showPlan && mode === 'weekly' ? weeklyPlanRows(sessions, pickedId, session.timezone) : []
  const plan = showPlan && mode === 'weekly' && untilDate ? { untilDate, sentence: weeklySentence(sessions, pickedId, session.timezone), count: rows.length } : null
  const header = classHeader(session, session.timezone, weekly, pattern)
  const level = levelLabel(session.levelSystem, session.levelMin, session.levelMax)
  const spots = !perLesson ? seatsLabel(session.seatsTaken, session.capacity) : null
  const levelSpots = [level ? `Level ${level}` : null, spots].filter(Boolean).join(' · ')
  return (
    <div className="space-y-4">
      {first && (
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">{header.kindLine}</p>
          <p className="font-medium">{header.priceLine}</p>
          <p className="text-muted-foreground">{header.coachLine}</p>
        </div>
      )}
      {first && showPlan && (
        <div className="grid grid-cols-2 gap-2">
          {(['once', 'weekly'] as const).map((value) => {
            const on = mode === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                onClick={() => setMode(value)}
                className={cn(
                  'flex h-[46px] items-center justify-center gap-1.5 rounded-[12px] border text-sm font-semibold',
                  on ? 'border-[#4F7463] bg-white text-foreground' : 'border-[#6F9986] bg-white text-muted-foreground',
                )}
              >
                {on && <Check className="h-4 w-4 text-[#4F7463]" aria-hidden />}
                {value === 'once' ? 'Once' : 'Weekly'}
              </button>
            )
          })}
        </div>
      )}
      {first && sessions.length > 1 && (
        <div className="space-y-2">
          <WhichDateButtons sessions={sessions} pickedId={pickedId} timeZone={session.timezone} query={query} notes={dateNotes} />
          {mode === 'once' && <p className="text-sm font-medium">{justLine(session, session.timezone)}</p>}
        </div>
      )}
      {first && levelSpots ? <p className="text-sm text-muted-foreground">{levelSpots}.</p> : null}
      <BookPanel
        key={`${session.id}:${mode}`}
        session={session}
        signedIn={signedIn}
        family={family}
        picked={picked}
        credits={credits}
        full={full}
        payOptions={payOptions}
        suggestedMethod={suggestedMethod}
        noun={noun}
        perLesson={perLesson}
        plan={plan}
        ask={ask}
        sessionHow={sessionHow}
        invites={invites}
        nowMs={nowMs}
        onStep={setStep}
      />
    </div>
  )
}
