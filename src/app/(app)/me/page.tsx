import Link from 'next/link'
import { ShareButton } from '@/components/share-button'
import { Avatar } from '@/components/avatar'
import { buttonVariants } from '@/components/ui/button'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'
import { meGroupRows } from '@/lib/settings-layout'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { resolveAuth } from '@/server/auth/session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { appUrl } from '@/server/config'
import { qrSvg } from '@/server/qr-svg'
import type { CommandOutput } from '@/server/commands/registry'
import { MeProfile } from './me-profile'

type Group = CommandOutput<'me.get'>['groups'][number]
type Row = Group['rows'][number]

const rowClass = 'flex min-h-[53px] w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-[#fafafa]'
const TITLED = new Set<Group['key']>(['family'])

function MeRow({ row }: { row: Row }) {
  const text = (
    <span className="min-w-0">
      <span className="block text-[15px] font-[620]">{row.title}</span>
      {row.detail && <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>}
    </span>
  )
  if (!row.path) return <div className={rowClass}>{text}</div>
  return (
    <Link href={row.path} className={rowClass}>
      {row.key.startsWith('kid:') && <Avatar name={row.title} photoUrl={row.photoUrl ?? null} size={44} shape="square" />}
      <span className="min-w-0 flex-1">{text}</span>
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
  const auth = actor.adultConfirmed && !actor.providerId && !share?.share ? await resolveAuth() : null
  const qr = auth?.kind === 'web' && auth.via === 'cookie' ? { boundary: chatBoundaryOf(auth.authSessionKey), origin: appUrl() } : null
  const providerShare = share?.share ? { url: share.share.url, text: share.share.text, qr: await qrSvg(share.share.url) } : null
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="px-1 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{ME_TABS_COPY.me}</h1>
      <MeProfile name={account.displayName || profile?.title || actor.displayName} username={account.username} detail={profile?.detail ?? null} detailPath={profile?.path ?? null} photoUrl={account.photoUrl} qr={qr} providerShare={providerShare} />
      {(publicPage?.path || share?.share) && (
        <div className="grid grid-cols-2 gap-3">
          {publicPage?.path && <Link href={publicPage.path} className={cn(buttonVariants({ variant: 'outline' }), 'h-11 w-full')}>{publicPage.title}</Link>}
          {share?.share && <ShareButton title={share.share.text} url={share.share.url} label={share.title} className="h-11 w-full" />}
        </div>
      )}
      {groups.filter((g) => g.key !== 'you' && g.key !== 'settings' && meGroupRows(g.key, g.rows).length).map((g) => (
        <section key={g.key} aria-label={g.title}>
          {TITLED.has(g.key) && <h2 className="px-4 pb-1 pt-3 text-sm font-medium text-muted-foreground">{g.title}</h2>}
          <ul className="divide-y border-y bg-white">
            {meGroupRows(g.key, g.rows).map((r) => <li key={r.key}><MeRow row={r} /></li>)}
          </ul>
        </section>
      ))}
      <section aria-label={ME_COPY.settings}>
        <ul className="divide-y border-y bg-white">
          <li><MeRow row={{ key: 'settings', title: ME_COPY.settings, detail: null, path: '/settings', action: null }} /></li>
        </ul>
      </section>
    </div>
  )
}
