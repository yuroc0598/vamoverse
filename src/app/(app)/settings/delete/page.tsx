import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { DeleteAccount } from '../account/account-form'

export default async function DeleteAccountPage() {
  await requireOnboarded()
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.deleteAccount} />
      <Section title={ME_COPY.deleteAccount} description="Cancel upcoming bookings first. Payment records are kept for accounting, without your details.">
        <DeleteAccount />
      </Section>
    </>
  )
}
