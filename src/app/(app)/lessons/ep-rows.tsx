import { Fragment } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { factGroups, type DetailLine } from '@/lib/detail-lines'
import { cn } from '@/lib/utils'

export function EpSection({ title, children, hideTitle = false }: { title: string; children: React.ReactNode; hideTitle?: boolean }) {
  return (
    <section aria-label={title} className="mb-5 last:mb-0">
      <h2 className={hideTitle ? 'sr-only' : cn('mb-1 text-sm font-semibold', EP.text.secondary)}>{title}</h2>
      <ul>{children}</ul>
    </section>
  )
}

export function EpDetailLines({ lines }: { lines: DetailLine[] }) {
  return (
    <>
      {lines.filter(Boolean).map((line, index) => typeof line === 'object' && line
        ? (
          <span key={index} className={cn('block break-words text-xs leading-snug', EP.text.secondary)}>
            {factGroups(line.wrap).map((group, n) => <Fragment key={n}>{n > 0 && ' '}<span className="inline-block max-w-full">{group}</span></Fragment>)}
          </span>
        )
        : <span key={index} className={cn('block truncate text-xs', EP.text.secondary)}>{line as string}</span>)}
    </>
  )
}

export const EP_ROW_LINK = 'flex w-full min-h-11 items-center justify-between gap-3 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green'

export function EpListRowLink({ href, title, lines, bold = false, icon }: { href: string; title: string; lines: DetailLine[]; bold?: boolean; icon?: React.ReactNode }) {
  return (
    <Link href={href} className={EP_ROW_LINK}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className={cn('block text-sm', bold ? 'font-bold' : 'font-medium', EP.text.title)}>{title}</span>
        <EpDetailLines lines={lines} />
      </span>
      <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.link)} aria-hidden />
    </Link>
  )
}

export function EpListRow({ href, title, lines, bold = false, icon }: { href: string; title: string; lines: DetailLine[]; bold?: boolean; icon?: React.ReactNode }) {
  return (
    <li className={EP.row}>
      <EpListRowLink href={href} title={title} lines={lines} bold={bold} icon={icon} />
    </li>
  )
}
