import { formatPhone } from '@/lib/phone'
import { ratingValueText, SETTINGS_PAGE_COPY, TIER_LABELS } from '@/lib/format'
import { SubHeader } from '@/components/hub-rows'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { canAddFirstChild, FIRST_CHILD_HREF } from '@/lib/settings-layout'
import { ProfileRows } from './profile-rows'

export default async function ProfilePage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [family, account, firstChild] = await Promise.all([run('family.list', {}), run('account.get', {}), canAddFirstChild(() => run('me.get', {}))])
  const me = family.find((p) => p.id === actor.playerId)
  const parts = me ? [me.utrSingles != null ? `UTR ${me.utrSingles}` : null, me.ntrp != null ? `NTRP ${ratingValueText('ntrp', me.ntrp)}` : null, me.wtn != null ? `WTN ${me.wtn}` : null].filter(Boolean) : []
  const rating = parts.length ? parts.join(' · ') : me?.tier ? TIER_LABELS[me.tier] : null
  return (
    <div className="space-y-3">
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={SETTINGS_PAGE_COPY.profile} />
      <ProfileRows name={account.displayName || actor.displayName} username={account.username} photoUrl={account.photoUrl} phone={formatPhone(actor.phone)} email={account.email} rating={rating} addChildHref={firstChild && actor.adultConfirmed ? FIRST_CHILD_HREF : null} />
    </div>
  )
}
