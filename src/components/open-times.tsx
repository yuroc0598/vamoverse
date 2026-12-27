'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { listOpenTimes, quoteOpenTime } from '@/api/sdk.gen'
import type { OpenSlot, OpenTimes, SlotQuote } from '@/api/types.gen'
import { send } from '@/lib/client/actions'
import { Avatar } from '@/components/avatar'
import { RequestLessonPanel, type LessonRequestPanelProps } from '@/components/request-lesson'
import { SlotBookingSheet } from '@/components/slot-booking'
import { LESSON_REQUEST_COPY, firstNameOf } from '@/lib/format'
import {
  OPEN_TIMES_COPY,
  OPEN_TIMES_PICK_KEY,
  conflictNextDate,
  hasAnySlots,
  liveSlots,
  nextAvailable,
  openHeading,
  openSlots,
  openStrip,
  slotMs,
  slotRow,
} from '@/lib/open-times'

export interface OpenTimesSectionProps {
  open: OpenTimes
  slug: string
  role: 'private' | 'hitting' | null
  signedIn: boolean
  signInHref: string
  forPlayerId?: string | null
  lessonRequest: LessonRequestPanelProps | null
  initialSelected?: string | null
  initialPicked?: string | null
  initialNotice?: string | null
  inviteSubtitle?: string | null
  onSlotQuoted?: (slot: OpenSlot, quote: SlotQuote) => void
}

interface StashedPick {
  slug: string
  date: string
  startsAt: string
}

function readStash(): StashedPick | null {
  try {
    const raw = sessionStorage.getItem(OPEN_TIMES_PICK_KEY)
    if (!raw) return null
    const pick = JSON.parse(raw) as StashedPick
    return typeof pick?.slug === 'string' && typeof pick?.date === 'string' && typeof pick?.startsAt === 'string' ? pick : null
  } catch {
    return null
  }
}

function OpenTimesHeader({ open, subtitle, onBack }: { open: OpenTimes; subtitle?: string | null; onBack: () => void }) {
  return (
    <div className="bg-ep-hero px-4 pb-3 pt-4">
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} aria-label="Back"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white">
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </button>
        <Avatar name={open.provider.name} photoUrl={open.provider.photoUrl} size={40} />
        <div>
          <h2 className="text-2xl font-bold leading-tight">{OPEN_TIMES_COPY.availability}</h2>
          <p className="text-sm text-emerald-pearl-readable">{subtitle ?? open.provider.name}</p>
        </div>
      </div>
    </div>
  )
}

export function OpenTimesSection({ open: initial, slug, role, signedIn, signInHref, forPlayerId, lessonRequest, initialSelected, initialPicked, initialNotice, inviteSubtitle, onSlotQuoted }: OpenTimesSectionProps) {
  const router = useRouter()
  const [open, setOpen] = useState(initial)
  const [selected, setSelected] = useState(initialSelected ?? initial.today)
  const [picked, setPicked] = useState<string | null>(initialPicked ?? null)
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null)
  const [quoting, setQuoting] = useState<string | null>(null)
  const [sheet, setSheet] = useState<{ slot: OpenSlot; quote: SlotQuote } | null>(null)
  const [now] = useState(() => Date.now())
  const stripRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const stash = readStash()
    if (stash && stash.slug === slug && signedIn) {
      setSelected(stash.date)
      setPicked(openSlots(initial, stash.date).find((slot) => slotMs(slot.startsAt) === slotMs(stash.startsAt))?.slotToken ?? null)
      try {
        sessionStorage.removeItem(OPEN_TIMES_PICK_KEY)
      } catch {
      }
    }
  }, [slug, signedIn, initial])

  useEffect(() => {
    stripRef.current?.querySelector<HTMLElement>(`[data-date="${selected}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [selected])

  async function refresh(from?: string) {
    const fresh = await send(listOpenTimes, { path: { slug }, query: { role: role ?? undefined, days: 42, ...(forPlayerId ? { forPlayerId } : {}), ...(from ? { from } : {}) } }).catch(() => null)
    if (fresh) {
      setOpen(fresh)
      return fresh
    }
    return null
  }

  async function choose(slot: OpenSlot) {
    if (quoting) return
    if (!signedIn) {
      try {
        sessionStorage.setItem(OPEN_TIMES_PICK_KEY, JSON.stringify({ slug, date: selected, startsAt: slot.startsAt }))
      } catch {
      }
      router.push(signInHref)
      return
    }
    setQuoting(slot.slotToken)
    try {
      const quote = await send(quoteOpenTime, { body: { slotToken: slot.slotToken } })
      setPicked(slot.slotToken)
      if (onSlotQuoted) onSlotQuoted(slot, quote)
      else setSheet({ slot, quote })
    } catch (error) {
      const next = conflictNextDate(error)
      setNotice(error instanceof Error ? error.message : OPEN_TIMES_COPY.emptyDay)
      setPicked(null)
      const fresh = await refresh()
      if (fresh && next && next !== selected) setSelected(next)
    } finally {
      setQuoting(null)
    }
  }

  function pickDay(date: string) {
    setSelected(date)
    setNotice(null)
  }

  async function takeSheet(error: unknown) {
    setSheet(null)
    const next = conflictNextDate(error)
    setNotice(error instanceof Error ? error.message : OPEN_TIMES_COPY.emptyDay)
    setPicked(null)
    const fresh = await refresh()
    if (fresh && next && next !== selected) setSelected(next)
  }

  if (!hasAnySlots(open)) {
    if (inviteSubtitle) {
      return (
        <div>
          <OpenTimesHeader open={open} subtitle={inviteSubtitle} onBack={() => router.back()} />
          <div className="px-4 pt-4">
            <p className="font-medium">{LESSON_REQUEST_COPY.noOpenTimes.replace('{coach}', firstNameOf(open.provider.name))}</p>
          </div>
        </div>
      )
    }
    if (!lessonRequest) return null
    return (
      <div>
        <OpenTimesHeader open={open} subtitle={inviteSubtitle} onBack={() => router.back()} />
        <div className="px-4 pt-4">
          <RequestLessonPanel {...lessonRequest} />
        </div>
      </div>
    )
  }

  const days = openStrip(open)
  const slots = liveSlots(open, selected, now)
  const next = nextAvailable(open, selected, now)

  return (
    <div>
      <OpenTimesHeader open={open} subtitle={inviteSubtitle} onBack={() => router.back()} />
      {sheet && (
        <SlotBookingSheet
          slot={sheet.slot}
          quote={sheet.quote}
          slug={slug}
          role={role}
          coachName={open.provider.name}
          timeZone={open.timezone}
          kindLabel={role === 'hitting' ? 'Paid hitting' : 'Private lesson'}
          lengthMinutes={open.lengthMinutes}
          initialPlayerId={forPlayerId ?? null}
          onTaken={takeSheet}
          onClose={() => setSheet(null)}
        />
      )}
      <div ref={stripRef} className="flex gap-2 overflow-x-auto px-4 py-3" role="tablist" aria-label={OPEN_TIMES_COPY.availability}>
        {days.map((day) => {
          const on = day.date === selected
          return (
            <button
              key={day.date}
              type="button"
              role="tab"
              data-date={day.date}
              aria-selected={on}
              aria-label={`${day.topLabel} ${day.dayNumber}`}
              onClick={() => pickDay(day.date)}
              className={`flex h-[52px] w-[46px] shrink-0 flex-col items-center justify-center rounded-[9px] border ${
                on ? 'border-[#4F7463] bg-[#4F7463] text-white' : 'border-[#E4E8E6] bg-white text-emerald-pearl-readable'
              }`}
            >
              <span className="text-[11px] font-semibold leading-tight">{day.topLabel}</span>
              <span className="text-sm font-bold leading-tight">{day.dayNumber}</span>
            </button>
          )
        })}
      </div>
      <div className="space-y-2 px-4 pb-4">
        {notice && <p role="alert" className="text-sm font-medium text-red-700">{notice}</p>}
        <h3 className="text-[13px] font-bold">{openHeading(selected, open.today)}</h3>
        {slots.length === 0 ? (
          <div className="space-y-3">
            <p className="text-sm">{OPEN_TIMES_COPY.emptyDay}</p>
            {next && (
              <button
                type="button"
                onClick={() => pickDay(next.date)}
                className="flex h-11 w-full items-center justify-center rounded-xl border border-[#4F7463] text-sm font-semibold text-[#4F7463]"
              >
                {next.label}
              </button>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-[#E4E8E6]">
            {slots.map((slot) => {
              const isPicked = picked === slot.slotToken
              return (
                <li key={slot.slotToken}>
                  <button
                    type="button"
                    onClick={() => choose(slot)}
                    disabled={quoting !== null}
                    aria-current={isPicked || undefined}
                    className={`flex min-h-[51px] w-full items-center gap-2 py-2 text-left text-sm font-semibold disabled:opacity-60 ${
                      isPicked ? 'rounded-xl border border-[#4F7463] px-3' : 'px-1'
                    }`}
                  >
                    <span className="min-w-0 flex-1">{slotRow(slot, open.timezone)}</span>
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
