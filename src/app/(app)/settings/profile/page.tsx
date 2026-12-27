import { formatPhone } from '@/lib/phone'
import { formatMoney, ME_PROFILE_COPY, ME_TABS_COPY, MY_PAGE_COPY, PROFILE_COPY, ratingValueText, SETTINGS_PAGE_COPY, TIER_LABELS } from '@/lib/format'
import { MY_PAGE_ORIGIN, MY_PAGE_PATH } from '@/lib/my-page'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getCoachSettings, getProfileVisibility, listCertifications, listCourts, listOfferings, listPlayers } from '@/api/sdk.gen'
import { settingsBoundary } from '../boundary'
import { PLAYER_PROFILE_PATH, ProfileRows } from './profile-rows'
import { ProfileShell } from './profile-shell'

export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const origin = from === MY_PAGE_ORIGIN || from === 'me' ? from : null
  const boundary = await settingsBoundary()
  const [listed, account, visibility] = await Promise.all([ask(listPlayers, {}), ask(getAccount, {}), ask(getProfileVisibility, {})])
  const switches: Record<string, boolean> = {}
  for (const s of visibility.switches) switches[s.key] = s.visible
  const ratingNote = visibility.switches.find((s) => s.key === 'rating')?.note ?? null
  const family = listed.items
  const me = family.find((p) => p.id === actor.playerId)
  const kids = family.filter((p) => p.id !== actor.playerId)
  const parts = me ? [me.utrSingles != null ? `UTR ${me.utrSingles}` : null, me.ntrp != null ? `NTRP ${ratingValueText('ntrp', me.ntrp)}` : null, me.wtn != null ? `WTN ${me.wtn}` : null].filter(Boolean) : []
  const rating = parts.length ? parts.join(' · ') : me?.tier ? TIER_LABELS[me.tier] : null
  const coaching = actor.providerId && actor.next === 'done' ? await ask(getCoachSettings) : null
  const extras = coaching ? await Promise.all([
    ask(listCourts).then((answer) => answer.items),
    ask(listCertifications).then((answer) => answer.items),
    coaching.offersCoaching ? ask(listOfferings, { query: { kind: 'lessons' } }).then((answer) => answer.current) : [],
  ]) : null
  const rates = coaching ? (coaching.offersCoaching
    ? [coaching.ratePrivateCents, coaching.rateSemiPrivateCents, coaching.rateGroupCents]
    : [coaching.rateHittingCents]).filter((cents): cents is number => cents != null) : []
  const groupClasses = extras ? extras[2].filter((item) => item.lessonType === 'group').length : 0
  const back = origin === MY_PAGE_ORIGIN
    ? { href: MY_PAGE_PATH, label: MY_PAGE_COPY.title }
    : origin === 'me'
      ? { href: '/me', label: ME_TABS_COPY.me }
      : { href: '/settings', label: SETTINGS_PAGE_COPY.title }
  return (
    <ProfileShell title={ME_PROFILE_COPY.editProfile} backHref={back.href} backLabel={back.label}>
      <ProfileRows boundary={boundary} name={account.displayName || actor.displayName} username={account.username} about={account.aboutMe} city={account.city} photoUrl={account.photoUrl} phone={formatPhone(actor.phone)} email={account.email} rating={rating} ratingHref={origin ? `${PLAYER_PROFILE_PATH}?from=${origin}` : PLAYER_PROFILE_PATH}
        prices={coaching ? { title: coaching.offersCoaching ? PROFILE_COPY.lessonsPrices : PROFILE_COPY.hittingPrices, value: rates.length ? rates.map(formatMoney).join(' · ') : null } : null}
        courts={coaching && extras ? { value: extras[0].length ? `${extras[0].length} court${extras[0].length === 1 ? '' : 's'}` : null } : null}
        credentials={coaching && extras ? { value: extras[1].length ? extras[1].map((c) => [c.name, c.level].filter(Boolean).join(' ')).join(', ') : null } : null}
        classes={coaching?.offersCoaching ? { value: groupClasses ? `All ${groupClasses}` : null } : null}
        kidCount={kids.length} from={origin} switches={switches} ratingNote={ratingNote} />
    </ProfileShell>
  )
}
