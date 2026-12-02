import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { ShareButton } from '@/components/share-button'
import { buttonVariants } from '@/components/ui/button'
import { ME_TABS_COPY } from '@/lib/format'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import type { CommandOutput } from '@/server/commands/registry'
import { FindMeRow } from './find-me-row'
import { MeProfile } from './me-profile'
import { SignOutButton } from './sign-out-button'

type Group = CommandOutput<'me.get'>['groups'][number]
type Row = Group['rows'][number]

const WEB_PATHS: Record<string, string> = { publicPage: '/me/public', prices: '/me/prices', cancelRules: '/me/cancel-rules' }
const withPath = (row: Row): Row => (WEB_PATHS[row.key] ? { ...row, path: WEB_PATHS[row.key] } : row)

const rowClass = 'flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50'
const TITLED = new Set<Group['key']>(['family', 'settings'])

function MeRow({ row }: { row: Row }) {
  const danger = row.key === 'delete'
  if (row.action === 'signOut') return <SignOutButton label={row.title} />
  const text = (
    <span className="min-w-0">
      <span className={cn('block text-sm font-medium', danger && 'text-red-700')}>{row.title}</span>
      {row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}
    </span>
  )
  if (!row.path) return <div className={rowClass}>{text}</div>
  return (
    <Link href={row.path} className={rowClass}>
      {text}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}

export default async function MePage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [{ groups }, account] = await Promise.all([run('me.get', {}), run('account.get', {})])
  const you = groups.find((g) => g.key === 'you')?.rows ?? []
  const profile = you.find((r) => r.key === 'profile')
  const publicPage = you.find((r) => r.key === 'publicPage')
  const share = you.find((r) => r.key === 'share')
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="px-1 text-3xl font-bold">{ME_TABS_COPY.me}</h1>
      <MeProfile name={account.displayName || profile?.title || actor.displayName} username={account.username} detail={profile?.detail ?? null} detailPath={profile?.path ?? null} />
      {(publicPage?.path || share?.share) && (
        <div className="grid grid-cols-2 gap-3">
          {publicPage?.path && <Link href={WEB_PATHS.publicPage} className={buttonVariants({ variant: 'outline', className: 'h-11 w-full' })}>{publicPage.title}</Link>}
          {share?.share && <ShareButton title={share.share.text} url={share.share.url} label={share.title} className="h-11 w-full" />}
        </div>
      )}
      {groups.filter((g) => g.key !== 'you' && (g.rows.length || g.key === 'settings')).map((g) => (
        <section key={g.key} aria-label={g.title}>
          {TITLED.has(g.key) && <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{g.title}</h2>}
          <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
            {g.key === 'settings' && <li><FindMeRow value={account.findVisibility} /></li>}
            {g.rows.map((r) => <li key={r.key}><MeRow row={withPath(r)} /></li>)}
          </ul>
        </section>
      ))}
    </div>
  )
}
