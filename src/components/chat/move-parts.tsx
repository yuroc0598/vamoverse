"use client"
import { CircleCheck, CircleMinus, CircleX, Hourglass, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
const ANSWER_BG = { waiting: 'bg-[#FFF1CF] text-[#5A3A00]', yes: 'bg-[#DCF1E4] text-[#1D4A33]', no: 'bg-[#FBE3E3] text-[#7C1D24]', off: 'bg-[#EEF1F0] text-[#3C4448]' } as const
const ANSWER_ICON = { waiting: Hourglass, yes: CircleCheck, no: CircleX, off: CircleMinus } as const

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
