import { ChevronLeft } from 'lucide-react'
import { ME_TABS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { HistoryBack } from './history-back'

export function BackLink({ href, label, prefetch, round, className, fromMarker }: { href: string; label: string; prefetch?: boolean; round?: boolean; className?: string; fromMarker?: string | null }) {
  if (round) {
    return (
      <HistoryBack href={href} label={label} prefetch={prefetch} fromMarker={fromMarker} className="flex h-11 w-11 items-center justify-center rounded-full bg-white">
        <ChevronLeft className="h-5 w-5 text-[#335C4A]" aria-hidden />
      </HistoryBack>
    )
  }
  return (
    <HistoryBack href={href} label={label} prefetch={prefetch} fromMarker={fromMarker} className={cn('-my-2 -ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-clay-600 hover:underline', className)}>
      <ChevronLeft className="h-4 w-4" aria-hidden /> {label}
    </HistoryBack>
  )
}

export function BackToMe() {
  return <BackLink href="/me" label={ME_TABS_COPY.me} />
}
