import { formatPhone } from '@/lib/phone'
import { MY_PAGE_COPY, ratingValueText, SETTINGS_PAGE_COPY, TIER_LABELS } from '@/lib/format'
import { MY_PAGE_ORIGIN, MY_PAGE_PATH } from '@/lib/my-page'
import { EmeraldPage } from '@/components/emerald/page'
import { EpBackLink } from '@/components/me-settings/ep-parts'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getMePage, listPlayers } from '@/api/sdk.gen'
import { canAddFirstChild, FIRST_CHILD_HREF } from '@/lib/settings-layout'
import { settingsBoundary } from '../boundary'
import { PLAYER_PROFILE_PATH, ProfileRows } from './profile-rows'

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const fromMyPage = from === MY_PAGE_ORIGIN
  const boundary = await settingsBoundary()
  const [listed, account, firstChild] = await Promise.all([ask(listPlayers, {}), ask(getAccount, {}), canAddFirstChild(() => ask(getMePage, {}))])
  const family = listed.items
  const me = family.find((p) => p.id === actor.playerId)
  const parts = me ? [me.utrSingles != null ? `UTR ${me.utrSingles}` : null, me.ntrp != null ? `NTRP ${ratingValueText('ntrp', me.ntrp)}` : null, me.wtn != null ? `WTN ${me.wtn}` : null].filter(Boolean) : []
  const rating = parts.length ? parts.join(' · ') : me?.tier ? TIER_LABELS[me.tier] : null
  return (
    <EmeraldPage title={SETTINGS_PAGE_COPY.profile} size="default" titleSize="default" back={<EpBackLink href={fromMyPage ? MY_PAGE_PATH : '/settings'} label={fromMyPage ? MY_PAGE_COPY.title : SETTINGS_PAGE_COPY.title} />}>
      <ProfileRows boundary={boundary} name={account.displayName || actor.displayName} username={account.username} city={account.city} photoUrl={account.photoUrl} phone={formatPhone(actor.phone)} email={account.email} rating={rating} ratingHref={fromMyPage ? `${PLAYER_PROFILE_PATH}?from=${MY_PAGE_ORIGIN}` : PLAYER_PROFILE_PATH} addChildHref={firstChild && actor.adultConfirmed ? FIRST_CHILD_HREF : null} from={fromMyPage ? MY_PAGE_ORIGIN : null} />
    </EmeraldPage>
  )
}
