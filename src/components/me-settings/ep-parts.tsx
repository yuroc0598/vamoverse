import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBack, EpSectionHeading } from '@/components/emerald/controls'
import { EP } from '@/components/emerald/styles'
import { SETTINGS_PAGE_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'

export function EpBackLink({ href, label, dataLog = 'me.subBack' }: { href: string; label: string; dataLog?: string }) {
  return <EpBack href={href} label={label} data-log={dataLog} />
}

export const EP_ROW = cn(EP.row, EP.settingsRow, 'w-full text-left text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green', EP.text.title)
export const EP_ROW_ICON = cn('h-[18px] w-[18px] shrink-0', EP.text.link)

export function EpRow({ href, icon: Icon, title, value, chevron = false, danger = false, dataLog }: {
  href: string; icon?: React.ComponentType<{ className?: string }>; title: string; value?: string | null; chevron?: boolean; danger?: boolean; dataLog?: string
}) {
  return (
    <Link href={href} data-log={dataLog} className={cn(EP_ROW, danger && EP.text.danger)}>
      {Icon && <Icon className={cn(EP_ROW_ICON, danger && EP.text.danger)} aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="block">{title}</span>
        {value ? <span className={cn('block truncate text-[13px] font-normal', EP.text.secondary)}>{value}</span> : null}
      </span>
      {chevron && <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.secondary)} aria-hidden />}
    </Link>
  )
}

export function EpStaticRow({ title, value, dataLog }: { title: string; value: string; dataLog?: string }) {
  return (
    <div data-log={dataLog} className={EP_ROW}>
      <span className="min-w-0 flex-1">
        <span className="block">{title}</span>
        <span className={cn('block truncate text-[13px] font-normal', EP.text.secondary)}>{value}</span>
      </span>
    </div>
  )
}

export function SettingsLeaf({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <EmeraldPage title={title} size="default" titleSize="default" back={<EpBackLink href="/settings" label={SETTINGS_PAGE_COPY.title} />}>
      {children}
    </EmeraldPage>
  )
}

export function EpList({ label, children }: { label?: string; children: React.ReactNode }) {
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
