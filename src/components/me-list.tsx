import { Fragment } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Avatar } from '@/components/avatar'
import { factGroups, type DetailLine } from '@/lib/detail-lines'

export function ListSection({ title, children, hideTitle = false }: { title: string; children: React.ReactNode; hideTitle?: boolean }) {
  return (
    <section aria-label={title}>
      <h2 className={hideTitle ? 'sr-only' : 'mb-2 px-1 text-sm font-semibold text-muted-foreground'}>{title}</h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">{children}</ul>
    </section>
  )
}

export function DetailLines({ lines }: { lines: DetailLine[] }) {
  return (
    <>
      {lines.filter(Boolean).map((l, i) => typeof l === 'object' && l
        ? (
          <span key={i} className="block break-words text-xs leading-snug text-muted-foreground">
            {factGroups(l.wrap).map((group, n) => <Fragment key={n}>{n > 0 && ' '}<span className="inline-block max-w-full">{group}</span></Fragment>)}
          </span>
        )
        : <span key={i} className="block truncate text-xs text-muted-foreground">{l as string}</span>)}
    </>
  )
}

export function ListRow({ href, title, lines, avatar, bold = false }: { href: string; title: string; lines: DetailLine[]; avatar?: { photoUrl: string | null }; bold?: boolean }) {
  return (
    <li>
      <Link href={href} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
        {avatar && <Avatar name={title} photoUrl={avatar.photoUrl} />}
        <span className="min-w-0 flex-1">
          <span className={bold ? 'block text-sm font-bold' : 'block text-sm font-medium'}>{title}</span>
          <DetailLines lines={lines} />
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  )
}
