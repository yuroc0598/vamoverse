import { Section } from '@/components/page'
import { PhotoButton } from '@/components/photo-sheet'
import { PlayerProfileForm } from '@/components/player-profile-form'
import { ratingValueText, TIER_LABELS } from '@/lib/format'
import { familyReturnTarget } from '@/lib/family-hub'
import { safeNext } from '@/lib/navigation'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireOnboarded } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { ask } from '@/web/ask'
import { listPlayers } from '@/api/sdk.gen'
import { AddJuniorForm, RemoveJuniorButton } from './family-forms'
import { FamilyHub } from './family-hub'

export const dynamic = 'force-dynamic'

export default async function FamilySettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; next?: string; from?: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const juniors = (await ask(listPlayers, {})).items.filter((p) => p.guardianUserId)
  const { welcome, next: rawNext, from } = await searchParams
  const next = rawNext ? safeNext(rawNext) : null
  const level = (j: (typeof juniors)[number]) => {
    const parts = [j.utrSingles != null ? `UTR ${j.utrSingles}` : null, j.ntrp != null ? `NTRP ${ratingValueText('ntrp', j.ntrp)}` : null, j.wtn != null ? `WTN ${j.wtn}` : null].filter(Boolean)
    return parts.length ? parts.join(' · ') : j.tier ? TIER_LABELS[j.tier] : null
  }
  const kids = juniors.map((junior) => ({
    id: junior.id, name: junior.displayName, photoUrl: junior.photoUrl, level: level(junior),
    detail: (
      <Section id={junior.id} title={junior.displayName} actions={<RemoveJuniorButton playerId={junior.id} name={junior.displayName} upcomingCount={junior.upcomingCount} settling={junior.settling} />}>
        <div className="mb-4"><PhotoButton name={junior.displayName} photoUrl={junior.photoUrl} playerId={junior.id} size={56} /></div>
        <PlayerProfileForm player={junior} showName next={next} />
      </Section>
    ),
  }))
  const add = (
    <Section id="add" title="Add a junior" description="Juniors don’t get their own login. You book, pay, and receive every message for them.">
      <AddJuniorForm next={next} />
    </Section>
  )
  return <FamilyHub key={auth ? chatBoundaryOf(auth.authSessionKey) : 'signed-out'} kids={kids} add={add} welcome={Boolean(welcome)} returnTo={familyReturnTarget(from)} />
}
