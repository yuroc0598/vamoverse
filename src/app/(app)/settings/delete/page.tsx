import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { DeleteAccount } from './delete-account'

export default async function DeleteAccountPage() {
  const actor = await requireOnboarded()
  const hasJuniors = (await runAs(actor)('family.list', {})).some((p) => p.guardianUserId != null)
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.deleteAccount} />
      <Section title={ME_COPY.deleteAccount} description="Cancel upcoming bookings first. Payment records are kept for accounting, without your details.">
        <DeleteAccount hasJuniors={hasJuniors} />
      </Section>
    </>
  )
}
