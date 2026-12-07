import { GraduationCap, Settings, Users, UsersRound, Wallet } from 'lucide-react'
import { RacketIcon } from '@/components/racket-icon'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'
import { meGroupRows } from '@/lib/settings-layout'
import { EmeraldPage } from '@/components/emerald/page'
import { EpList, EpRow } from '@/components/me-settings/ep-parts'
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
      <EpList label={ME_TABS_COPY.me}>
        {money?.path && <li><EpRow href={money.path} icon={Wallet} title={money.title} dataLog="me.money" /></li>}
        {main.map((r) => r.path && <li key={r.key}><EpRow href={r.path} icon={COACHING_ICONS[r.key]} title={r.title} /></li>)}
        {familyRow && <li><EpRow href={familyRow.path} icon={UsersRound} title={familyRow.title} dataLog="me.family" /></li>}
        <li><EpRow href="/settings" icon={Settings} title={ME_COPY.settings} dataLog="me.settings" /></li>
      </EpList>
    </EmeraldPage>
  )
}
