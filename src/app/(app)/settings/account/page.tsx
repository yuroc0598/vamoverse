import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { ACCOUNT_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { ChangePasswordForm } from './account-form'
import { LegacyAccountAnchor } from './legacy-anchor'

export default async function AccountSettingsPage() {
  const actor = await requireOnboarded()
  return (
    <>
      <LegacyAccountAnchor />
      <SubHeader href="/settings/profile" back={SETTINGS_PAGE_COPY.profile} title={SETTINGS_PAGE_COPY.password} />
      <Section title={ACCOUNT_COPY.passwordTitle}>
        <ChangePasswordForm username={actor.phone ?? ''} />
      </Section>
    </>
  )
}
