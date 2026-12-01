import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { ShareButton } from '@/components/share-button'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import type { CommandOutput } from '@/server/commands/registry'
import { SignOutButton } from './sign-out-button'

type Row = CommandOutput<'me.get'>['groups'][number]['rows'][number]

const rowClass = 'flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50'

function RowText({ row, danger }: { row: Row; danger: boolean }) {
  return (
    <span className="min-w-0">
      <span className={cn('block text-sm font-medium', danger && 'text-red-700')}>{row.title}</span>
      {row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}
    </span>
  )
}

function MeRow({ row, first }: { row: Row; first: boolean }) {
  const danger = row.key === 'delete'
  if (row.action === 'signOut') return <SignOutButton label={row.title} />
  if (row.action === 'share' && row.share) return <div className="px-4 py-3"><ShareButton title={row.share.text} url={row.share.url} label={row.title} /></div>
  if (!row.path) return <div className={rowClass}><RowText row={row} danger={danger} /></div>
  return (
    <Link href={row.path} className={rowClass}>
      {first && row.key === 'profile'
        ? <span className="min-w-0"><span className="block text-xl font-bold">{row.title}</span>{row.detail && <span className="block text-sm text-muted-foreground">{row.detail}</span>}</span>
        : <RowText row={row} danger={danger} />}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}

export default async function MePage() {
  const actor = await requireOnboarded()
  const { groups } = await runAs(actor)('me.get', {})
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {groups.filter((g) => g.rows.length).map((g) => (
        <section key={g.key}>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{g.title}</h2>
          <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
            {g.rows.map((r, i) => <li key={r.key}><MeRow row={r} first={i === 0} /></li>)}
          </ul>
        </section>
      ))}
    </div>
  )
}
