import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { COACH_CALENDAR_COPY } from '@/lib/calendar-format'

export function CourtsHeader({ href }: { href: string }) {
  return (
    <div className="flex min-h-11 items-center gap-1.5 max-md:-mx-4 max-md:border-b max-md:border-[#e3e3e6] max-md:px-4 md:block md:min-h-0 md:space-y-5">
      <Link href={href} data-log="calendar.courts.back" className="flex h-11 min-w-11 shrink-0 items-center justify-start gap-0.5 pr-2 text-sm font-medium text-clay-600 hover:text-clay-700 hover:underline md:-my-2 md:-ml-1 md:h-auto md:min-h-11 md:w-fit md:pr-3">
        <ChevronLeft className="h-6 w-6 md:h-4 md:w-4" aria-hidden />
        <span>{COACH_CALENDAR_COPY.gapBack}</span>
      </Link>
      <h1 className="min-w-0 font-bold max-md:truncate max-md:text-[17px] md:px-1 md:text-2xl">{COACH_CALENDAR_COPY.courts}</h1>
    </div>
  )
}
