import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PlayerProfileAutosave } from './player-profile-autosave'

export default async function PlayerProfilePage() {
  const actor = await requireOnboarded()
  const family = await runAs(actor)('family.list', {})
  const me = family.find((p) => p.id === actor.playerId)
  return (
    <div className="space-y-3">
      <SubHeader href="/settings/profile" back={SETTINGS_PAGE_COPY.profile} title="Player profile" />
      <Section title="Your player profile" description="Helps coaches place you in the right group. Everything here is optional.">
        {me ? <PlayerProfileAutosave player={me} /> : null}
      </Section>
    </div>
  )
}
