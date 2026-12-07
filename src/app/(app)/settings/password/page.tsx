import { SubHeader } from '@/components/hub-rows'
import { Section } from '@/components/page'
import { ACCOUNT_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { settingsBoundary } from '../boundary'
import { ChangePasswordForm } from './password-form'

export default async function PasswordPage() {
  const [actor, boundary] = await Promise.all([requireOnboarded(), settingsBoundary()])
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={SETTINGS_PAGE_COPY.password} />
      <Section title={ACCOUNT_COPY.passwordTitle}>
        <ChangePasswordForm username={actor.phone ?? ''} boundary={boundary} />
      </Section>
    </>
  )
}
