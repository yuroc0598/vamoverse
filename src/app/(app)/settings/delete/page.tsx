import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listPlayers } from '@/api/sdk.gen'
import { DeleteAccount } from './delete-account'

export default async function DeleteAccountPage() {
  await requireOnboarded()
  const hasJuniors = (await ask(listPlayers, {})).items.some((p) => p.guardianUserId != null)
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.deleteAccount} />
      <Section title={ME_COPY.deleteAccount} description="Cancel upcoming bookings first. Payment records are kept for accounting, without your details.">
        <DeleteAccount hasJuniors={hasJuniors} />
      </Section>
    </>
  )
}
