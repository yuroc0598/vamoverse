import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

export const HUB_ROW = 'relative flex min-h-[53px] w-full items-center gap-3 bg-white px-4 py-2 text-left text-[15px] font-semibold hover:bg-[#f9f9fa] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-court-500'
export const HUB_ICON = 'h-[18px] w-[18px] shrink-0 text-clay-500'

export function HubBlock({ label, children, className }: { label?: string; children: React.ReactNode; className?: string }) {
  return <ul aria-label={label} className={cn('border-y bg-white [&>li]:relative [&>li:not(:last-child)]:after:pointer-events-none [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:bottom-0 [&>li:not(:last-child)]:after:left-[50px] [&>li:not(:last-child)]:after:right-0 [&>li:not(:last-child)]:after:h-px [&>li:not(:last-child)]:after:bg-[#ededee]', className)}>{children}</ul>
}

export function HubItem({ children }: { children: React.ReactNode }) {
  return <li>{children}</li>
}

export function HubRow({ href, icon: Icon, title, trailing, chevron = false, danger = false, dataLog }: { href: string; icon?: LucideIcon; title: string; trailing?: React.ReactNode; chevron?: boolean; danger?: boolean; dataLog?: string }) {
  return (
    <Link href={href} data-log={dataLog} className={cn(HUB_ROW, danger && 'justify-center text-[#a3172a]')}>
      {Icon && <Icon className={HUB_ICON} aria-hidden />}
      <span className={cn('min-w-0 flex-1', danger && 'flex-none')}>{title}</span>
      {trailing}
      {chevron && <ChevronRight className="h-4 w-4 shrink-0 text-[#a8a9ae]" aria-hidden />}
    </Link>
  )
}

export function BandHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="bg-[#f3f3f4] px-4 pb-1.5 pt-3.5 text-[13px] font-semibold text-[#66676c]">{children}</h2>
}

export function SubHeader({ href, back, title }: { href: string; back: string; title: string }) {
  return (
    <div className="flex items-center gap-2">
      <Link href={href} aria-label={back} data-log="me.subBack" className="flex h-11 w-9 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
        <ChevronLeft className="h-6 w-6" aria-hidden />
      </Link>
      <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{title}</h1>
    </div>
  )
}

export function CompactHeader({ href, back, title }: { href: string; back: string; title: string }) {
  return (
    <div className="flex min-h-11 items-center gap-1.5">
      <Link href={href} aria-label={back} data-log="me.subBack" className="-ml-1 flex h-11 w-8 shrink-0 items-center justify-center text-clay-600 hover:text-clay-700">
        <ChevronLeft className="h-6 w-6" aria-hidden />
      </Link>
      <h1 className="min-w-0 truncate text-[17px] font-bold leading-tight">{title}</h1>
    </div>
  )
}
