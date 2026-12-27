import { CircleUser, Tent, Trophy, Users } from 'lucide-react'
import type { CalendarKind } from '@/lib/calendar-format'
import { TYPE_FILL, TYPE_TEXT } from '@/lib/calendar-type-color'
import { cn } from '@/lib/utils'

export function RacketGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" className={className}>
      <path d="M18,15A4,4 0 0,1 22,19A4,4 0 0,1 18,23A4,4 0 0,1 14,19A4,4 0 0,1 18,15M18,17A2,2 0 0,0 16,19A2,2 0 0,0 18,21A2,2 0 0,0 20,19A2,2 0 0,0 18,17M6.05,14.54C6.05,14.54 7.46,13.12 7.47,10.3C7.11,8.11 7.97,5.54 9.94,3.58C12.87,0.65 17.14,0.17 19.5,2.5C21.83,4.86 21.35,9.13 18.42,12.06C16.46,14.03 13.89,14.89 11.7,14.53C8.88,14.54 7.46,15.95 7.46,15.95L3.22,20.19L1.81,18.78L6.05,14.54M18.07,3.93C16.5,2.37 13.5,2.84 11.35,5C9.21,7.14 8.73,10.15 10.29,11.71C11.86,13.27 14.86,12.79 17,10.65C19.16,8.5 19.63,5.5 18.07,3.93Z" />
    </svg>
  )
}

export function BallGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className={className}>
      <path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0" />
      <path d="M6 5.3a9 9 0 0 1 0 13.4" />
      <path d="M18 5.3a9 9 0 0 0 0 13.4" />
    </svg>
  )
}

type Glyph = React.ComponentType<{ className?: string }>

const GLYPHS: Record<CalendarKind, Glyph> = {
  lesson: RacketGlyph,
  group_lesson: Users,
  hitting: BallGlyph,
  camp: Tent,
  tournament: Trophy,
  booking: CircleUser,
}

const COLOR: Record<CalendarKind, string> = {
  lesson: TYPE_TEXT.lesson,
  group_lesson: TYPE_TEXT.group,
  hitting: TYPE_TEXT.hitting,
  camp: TYPE_TEXT.camp,
  tournament: TYPE_TEXT.tournament,
  booking: '',
}

export function SessionKindIcon({ kind, className }: { kind: CalendarKind; className?: string }) {
  const Glyph = GLYPHS[kind]
  return <Glyph className={cn('h-4 w-4', COLOR[kind], className)} aria-hidden />
}

const FILL: Record<CalendarKind, string> = {
  lesson: TYPE_FILL.lesson,
  group_lesson: TYPE_FILL.group,
  hitting: TYPE_FILL.hitting,
  camp: TYPE_FILL.camp,
  tournament: TYPE_FILL.tournament,
  booking: '',
}

export function SessionKindChip({ kind, className }: { kind: CalendarKind; className?: string }) {
  const Glyph = GLYPHS[kind]
  return (
    <span aria-hidden className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', FILL[kind], COLOR[kind], className)}>
      <Glyph className="h-4 w-4" />
    </span>
  )
}
