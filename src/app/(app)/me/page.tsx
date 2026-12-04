import { Ban, CalendarDays, Globe, GraduationCap, Package, Settings, Tag, Users, UsersRound, Wallet } from 'lucide-react'
import { ME_COPY, ME_TABS_COPY } from '@/lib/format'
import { meGroupRows } from '@/lib/settings-layout'
import { HubBlock, HubItem, HubRow } from '@/components/hub-rows'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { resolveAuth } from '@/server/auth/session'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { appUrl } from '@/server/config'
import { qrSvg } from '@/server/qr-svg'
import { MeProfile } from './me-profile'

const COACHING_ICONS: Record<string, typeof Users> = { lessons: CalendarDays, hitting: GraduationCap, students: Users, packages: Package, prices: Tag, cancelRules: Ban }
const MAIN_ROWS = ['lessons', 'hitting', 'students']
const TOOL_ROWS = ['packages', 'prices', 'cancelRules']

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
  const tools = TOOL_ROWS.map((k) => coaching.find((r) => r.key === k)).filter((r) => r !== undefined)
  const familyRow = groups.some((g) => g.key === 'family') ? { title: ME_COPY.family, path: '/settings/family' } : null
  return (
    <div className="mx-auto max-w-2xl space-y-2.5">
      <h1 className="px-1 pb-1.5 text-[clamp(1.5rem,3.4vw,2.15rem)] font-[760] leading-[1.12] tracking-[-0.045em]">{ME_TABS_COPY.me}</h1>
      <MeProfile name={account.displayName || profile?.title || actor.displayName} username={account.username} photoUrl={account.photoUrl} publicPath={publicPage?.path ?? null} qr={qr} providerShare={providerShare} />
      {money?.path && <HubBlock label={ME_COPY.moneyGroup}><HubItem><HubRow href={money.path} icon={Wallet} title={money.title} dataLog="me.money" /></HubItem></HubBlock>}
      {main.length > 0 && <HubBlock label={ME_COPY.coaching}>{main.map((r) => r.path && <HubItem key={r.key}><HubRow href={r.path} icon={COACHING_ICONS[r.key]} title={r.title} /></HubItem>)}</HubBlock>}
      {familyRow && <HubBlock label={ME_COPY.family}><HubItem><HubRow href={familyRow.path} icon={UsersRound} title={familyRow.title} dataLog="me.family" /></HubItem></HubBlock>}
      {(publicPage?.path || tools.length > 0) && (
        <HubBlock label={ME_COPY.coaching}>
          {publicPage?.path && <HubItem><HubRow href={publicPage.path} icon={Globe} title={publicPage.title} /></HubItem>}
          {tools.map((r) => r.path && <HubItem key={r.key}><HubRow href={r.path} icon={COACHING_ICONS[r.key]} title={r.title} /></HubItem>)}
        </HubBlock>
      )}
      <HubBlock label={ME_COPY.settings}><HubItem><HubRow href="/settings" icon={Settings} title={ME_COPY.settings} dataLog="me.settings" /></HubItem></HubBlock>
    </div>
  )
}
