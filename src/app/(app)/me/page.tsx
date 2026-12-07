import { GraduationCap, Settings, Users, UsersRound, Wallet } from 'lucide-react'
import { RacketIcon } from '@/components/racket-icon'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'
import { meGroupRows } from '@/lib/settings-layout'
import { EmeraldPage } from '@/components/emerald/page'
import Link from 'next/link'
import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { resolveAuth } from '@/server/auth/session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { appUrl } from '@/server/config'
import { qrSvg } from '@/server/qr-svg'
import { MeProfile } from './me-profile'

const COACHING_ICONS: Record<string, React.ComponentType<{ className?: string }>> = { lessons: RacketIcon, hitting: GraduationCap, students: Users }
const MAIN_ROWS = ['lessons', 'hitting', 'students']

export default async function MePage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [{ groups }, account] = await Promise.all([run('me.get', {}), run('account.get', {})])
  const rowsOf = (key: string) => meGroupRows(key, groups.find((g) => g.key === key)?.rows ?? [])
  const you = rowsOf('you')
  const profile = you.find((r) => r.key === 'profile')
  const publicPage = you.find((r) => r.key === 'publicPage')
  const share = you.find((r) => r.key === 'share')
  const auth = actor.adultConfirmed && !actor.providerId && !share?.share ? await resolveAuth() : null
  const qr = auth?.kind === 'web' && auth.via === 'cookie' ? { boundary: chatBoundaryOf(auth.authSessionKey), origin: appUrl() } : null
  const providerShare = share?.share ? { url: share.share.url, text: share.share.text, qr: await qrSvg(share.share.url) } : null
  const money = rowsOf('money')[0]
  const coaching = rowsOf('coaching')
  const main = MAIN_ROWS.map((k) => coaching.find((r) => r.key === k)).filter((r) => r !== undefined)
  const familyRow = groups.some((g) => g.key === 'family') ? { title: ME_COPY.family, path: '/settings/family' } : null
  return (
    <EmeraldPage title={ME_TABS_COPY.me}>
      <MeProfile name={account.displayName || profile?.title || actor.displayName} username={account.username} photoUrl={account.photoUrl} publicPath={publicPage?.path ?? null} qr={qr} providerShare={providerShare} />
      {money?.path && <MeBlock><MeRow href={money.path} icon={Wallet} title={money.title} dataLog="me.money" /></MeBlock>}
      {main.length > 0 && <MeBlock>{main.map((r) => r.path && <MeRow key={r.key} href={r.path} icon={COACHING_ICONS[r.key]} title={r.title} />)}</MeBlock>}
      {familyRow && <MeBlock><MeRow href={familyRow.path} icon={UsersRound} title={familyRow.title} dataLog="me.family" /></MeBlock>}
      <MeBlock><MeRow href="/settings" icon={Settings} title={ME_COPY.settings} dataLog="me.settings" /></MeBlock>
    </EmeraldPage>
  )
}

// r6 p.14: no group labels; each group is a 9px-separated block and hairlines divide only the rows inside a block.
function MeBlock({ children }: { children: React.ReactNode }) {
  return <ul className="mt-[9px]">{children}</ul>
}

function MeRow({ href, icon: Icon, title, dataLog }: { href: string; icon: React.ComponentType<{ className?: string }>; title: string; dataLog?: string }) {
  return (
    <li className={cn(EP.row, 'focus-within:bg-emerald-pearl-pearl-white')}>
      <Link href={href} data-log={dataLog} className={cn(EP.settingsRow, 'w-full gap-3.5 text-left text-[15px] font-semibold', EP.text.title, 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-pearl-emerald-green')}>
        <Icon className={cn('h-5 w-5 shrink-0', EP.text.link)} aria-hidden />
        <span className="min-w-0 flex-1">{title}</span>
      </Link>
    </li>
  )
}
