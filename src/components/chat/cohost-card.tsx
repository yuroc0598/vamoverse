"use client"
import Link from 'next/link'
import { Calendar, CalendarClock, Mail, MapPin, Tent, Trophy, UserCheck, type LucideIcon } from 'lucide-react'
import { TYPE_TEXT } from '@/lib/calendar-type-color'
import { withFrom } from '@/lib/back'
import { MoveAnswerBox } from '@/components/chat/move-parts'
import { COHOST_COPY as C } from '@/lib/format'
import { cohostView, type CohostInvite, type CohostKind } from '@/lib/cohost-invite'
import { cn } from '@/lib/utils'

const KIND_ICON: Record<CohostKind, LucideIcon> = { camp: Tent, tournament: Trophy }

export function CohostCardView({ card, from }: {
  card: CohostInvite
  from: string | null
}) {
  const view = cohostView(card)
  const TitleIcon = KIND_ICON[card.kind]
  const rows = [
    ...(view.when ? [{ icon: Calendar, label: 'DATE · TIME', value: view.when }] : []),
    ...(view.place ? [{ icon: MapPin, label: 'LOCATION', value: view.place }] : []),
    ...(view.powers ? [{ icon: UserCheck, label: C.asCohost, value: view.powers }] : []),
  ]
  return (    <div className="w-[274px] max-w-full rounded-[16px] border-[1.5px] bg-white" style={{ borderColor: view.band.color }} data-cohost-card={card.hostId}>
      <div className="flex items-center gap-2 rounded-t-[14px] px-[14px] py-[9px] text-[14px] font-bold text-white" style={{ backgroundColor: view.band.color }}>
        <Mail className="h-[18px] w-[18px] shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">{view.band.text}</span>
        <span>{view.band.kindWord}</span>
      </div>
      <p className="flex items-start gap-2.5 px-3 pb-1 pt-2.5 text-[16px] font-bold leading-snug text-[#1D2124]">
        <TitleIcon className={cn('mt-[3px] h-[18px] w-[18px] shrink-0', TYPE_TEXT[card.kind])} aria-hidden />
        <span>{view.title}</span>
      </p>
      {rows.length > 0 && (
        <>
          <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />
          <div>
            {rows.map((row, i) => (
              <div key={row.label}>
                {i > 0 && <div aria-hidden className="mx-[14px] border-t border-[#E3EBE6]" />}
                <div className="flex items-start gap-2.5 px-3 py-2">
                  <row.icon className="mt-[2px] h-[18px] w-[18px] shrink-0 text-[#1D2124]" aria-hidden />
                  <p className="min-w-0">
                    <span className="block text-[11px] font-semibold uppercase tracking-wide text-[#61686B]">{row.label}</span>
                    <span className="block text-[14.5px] text-[#1D2124]">{row.value}</span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="space-y-2 px-3 py-2.5">
        {view.need && (
          <div className="flex items-start gap-2">
            <CalendarClock className="mt-[1px] h-5 w-5 shrink-0 text-[#1D2124]" aria-hidden />
            <p className="min-w-0">
              <span className="block text-[15px] font-bold leading-snug text-[#1D2124]">{view.need.title}</span>
              {view.need.detail && <span className="block text-[13px] leading-snug text-[#3C4448]">{view.need.detail}</span>}
            </p>
          </div>
        )}
        {view.box && <MoveAnswerBox tone={view.box.tone} title={view.box.title} detail={view.box.detail} />}
        {view.button && (
          <div className="border-t border-[#E3EBE6] pt-3">
            <Link href={from ? withFrom(card.path!, from) : card.path!} data-log="chat.cohostView" className="inline-flex h-11 w-full items-center justify-center rounded-full bg-[#426D57] text-[14px] font-semibold text-white">{view.button.label}</Link>
          </div>
        )}
      </div>
    </div>
  )
}
