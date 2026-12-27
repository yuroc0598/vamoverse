"use client"
import { Bandage, Briefcase, CalendarClock, CircleCheck, CircleMinus, CircleX, CloudRain, Ellipsis, Hourglass, MapPin, MapPinOff, MapPinX, Thermometer, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

const REASON_ICON: Record<string, LucideIcon> = {
  court_availability: MapPinOff,
  court: MapPinOff,
  weather: CloudRain,
  sick: Thermometer,
  injury: Bandage,
  work: Briefcase,
  work_school: Briefcase,
  new_time: CalendarClock,
  new_time_doesnt_work: CalendarClock,
  new_place: MapPinX,
  new_place_doesnt_work: MapPinX,
  other: Ellipsis,
}

const BAND_BG = { waiting: 'bg-[#FFE1A3]', changed: 'bg-[#D6EFDF]', stays: 'bg-[#ECEFF0]', replaced: 'bg-[#ECEFF0]' } as const
const BAND_TEXT = { waiting: 'text-[#5A3A00]', changed: 'text-[#1F4A35]', stays: 'text-[#454C50]', replaced: 'text-[#454C50]' } as const
const ANSWER_BG = { waiting: 'bg-[#FFF1CF] text-[#5A3A00]', yes: 'bg-[#DCF1E4] text-[#1D4A33]', no: 'bg-[#FBE3E3] text-[#7C1D24]', off: 'bg-[#EEF1F0] text-[#3C4448]' } as const
const ANSWER_ICON = { waiting: Hourglass, yes: CircleCheck, no: CircleX, off: CircleMinus } as const

export function MoveReasonIcon({ reasonKey, className }: { reasonKey: string; className?: string }) {
  const Icon = REASON_ICON[reasonKey] ?? Ellipsis
  return <Icon className={className ?? 'h-[18px] w-[18px] shrink-0'} aria-hidden />
}

export function MoveBand({ tone, icon, text }: { tone: keyof typeof BAND_BG; icon: 'clock' | 'pin'; text: string }) {
  const BandIcon = icon === 'pin' ? MapPin : CalendarClock
  return (
    <div className={cn('flex items-center gap-2.5 rounded-t-[14px] px-[14px] py-[9px] text-[14px] font-bold', BAND_BG[tone], BAND_TEXT[tone])}>
      <BandIcon className="h-[18px] w-[18px] shrink-0" aria-hidden />
      <span>{text}</span>
    </div>
  )
}

export function MoveRow({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 text-[14.5px] text-[#1D2124]">
      <Icon className="mt-[2px] h-[18px] w-[18px] shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </div>
  )
}

export function MoveAnswerBox({ tone, title, detail }: { tone: keyof typeof ANSWER_BG; title: string; detail: string | null }) {
  const Icon = ANSWER_ICON[tone]
  return (
    <div className={cn('flex items-start gap-2 rounded-[12px] px-2.5 py-2', ANSWER_BG[tone])}>
      <Icon className="mt-[1px] h-5 w-5 shrink-0" aria-hidden />
      <p className="min-w-0">
        <span className="block text-[15px] font-bold leading-snug">{title}</span>
        {detail && <span className="block text-[13px] leading-snug">{detail}</span>}
      </p>
    </div>
  )
}
