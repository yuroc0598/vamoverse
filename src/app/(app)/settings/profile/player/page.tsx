import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { PROFILE_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { MY_PAGE_ORIGIN } from '@/lib/my-page'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listPlayers } from '@/api/sdk.gen'
import { PlayerProfileAutosave } from './player-profile-autosave'

export default async function PlayerProfilePage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const family = (await ask(listPlayers, {})).items
  const me = family.find((p) => p.id === actor.playerId)
  return (
    <div className="space-y-3">
      <SubHeader href={from === MY_PAGE_ORIGIN ? `/settings/profile?from=${MY_PAGE_ORIGIN}` : '/settings/profile'} back={SETTINGS_PAGE_COPY.profile} title="Player profile" />
      <Section title="Your player profile" description="Helps coaches place you in the right group. Everything here is optional.">
        {me ? <PlayerProfileAutosave player={me} /> : null}
      </Section>
      <p className="px-1 text-xs text-muted-foreground">{PROFILE_COPY.autosave}</p>
    </div>
  )
}
