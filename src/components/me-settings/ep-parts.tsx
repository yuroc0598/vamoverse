import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EpBack, EpSectionHeading } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'

export function EpBackLink({ href, label, dataLog = 'me.subBack' }: { href: string; label: string; dataLog?: string }) {
  return <EpBack href={href} label={label} data-log={dataLog} />
}

export const EP_ROW = cn(EP.row, EP.settingsRow, 'w-full text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)
export const EP_ROW_ICON = cn('h-[18px] w-[18px] shrink-0', EP.text.link)
export const EP_ROW_LG = cn('relative flex min-h-[56px] w-full items-center gap-3 py-2 text-left text-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)
export const EP_ROW_ICON_LG = cn('h-6 w-6 shrink-0', EP.text.title)

export function EpRow({ href, icon: Icon, title, value, chevron = false, danger = false, dataLog }: {
  href: string; icon?: React.ComponentType<{ className?: string }>; title: string; value?: string | null; chevron?: boolean; danger?: boolean; dataLog?: string
}) {
  return (
    <Link href={href} data-log={dataLog} className={cn(EP_ROW_LG, danger && EP.text.danger)}>
      {Icon && <Icon className={cn(EP_ROW_ICON_LG, danger && EP.text.danger)} aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="block">{title}</span>
      </span>
      {value ? <span className={cn('shrink-0 text-[15px] font-normal', EP.text.secondary)}>{value}</span> : null}
      {chevron && <ChevronRight className="h-5 w-5 shrink-0 text-[#B9BFC2]" aria-hidden />}
    </Link>
  )
}



export function EpList({ label, children, split = 'full' }: { label?: string; children: React.ReactNode; split?: 'full' | 'words' }) {
  if (split === 'words') {
    return <ul aria-label={label} className="[&>li:not(:last-child)>*]:after:absolute [&>li:not(:last-child)>*]:after:bottom-0 [&>li:not(:last-child)>*]:after:left-9 [&>li:not(:last-child)>*]:after:right-0 [&>li:not(:last-child)>*]:after:h-px [&>li:not(:last-child)>*]:after:bg-emerald-pearl-line [&>li:not(:last-child)>*]:after:content-['']">{children}</ul>
  }
  return <ul aria-label={label} className="[&>li:not(:last-child)>*]:!border-b">{children}</ul>
}

export function EpSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <EpSectionHeading>{title}</EpSectionHeading>
      {children}
    </section>
  )
}
