'use client'
import { ChevronRight, Plus } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { PARENTAL_CONTROLS_COPY as C } from '@/lib/format'
import { ParentalCard } from './parental-chrome'

export interface ParentalKidRow { id: string; name: string; sub: string; photoUrl: string | null }

export function ParentalList({ kids, onOpenKid, onAdd }: { kids: ParentalKidRow[]; onOpenKid: (id: string) => void; onAdd: () => void }) {
  return (
    <>
      {kids.length > 0 && (
        <ParentalCard label={C.title}>
          <ul>
            {kids.map((kid) => (
              <li key={kid.id} className="group">
                <button type="button" data-log="family.open" onClick={() => onOpenKid(kid.id)}
                  className="flex w-full items-start gap-3 pt-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
                  <Avatar name={kid.name} photoUrl={kid.photoUrl} size={40} />
                  <span className="flex min-w-0 flex-1 items-center gap-1 border-b border-[#ECEEEE] pb-3 group-last:border-b-0">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[17px] leading-[1.3] text-[#1D2124]">{kid.name}</span>
                      <span className="block truncate text-[13px] text-[#646B6F]">{kid.sub}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#B9BFC2]" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </ParentalCard>
      )}
      <ParentalCard>
        <button type="button" data-log="family.add" onClick={onAdd}
          className="flex w-full items-center gap-3 py-3 text-left text-[17px] text-[#1D2124] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green">
          <Plus className="h-5 w-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{C.addChild}</span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[#B9BFC2]" aria-hidden />
        </button>
      </ParentalCard>
      {kids.length === 0 && <p className="px-4 text-sm text-[#646B6F]">{C.emptyNote}</p>}
    </>
  )
}
