import { Section } from '@/components/page'
import { PlayerProfileForm } from '@/components/player-profile-form'
import { ACCOUNT_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { AccountForm, ChangePasswordForm, DeleteAccount, NotificationsForm } from './account-form'
import { formatPhone } from '@/lib/phone'

export default async function AccountSettingsPage() {
  const actor = await requireOnboarded()
  const run = runAs(actor)
  const [family, account] = await Promise.all([run('family.list', {}), run('account.get', {})])
  const me = family.find((p) => p.id === actor.playerId)!
  return (
    <>
      <Section id="account" className="scroll-mt-20" title={ACCOUNT_COPY.accountTitle} description={formatPhone(actor.phone) ?? undefined}>
        <AccountForm displayName={actor.displayName} email={account.email ?? ''} />
      </Section>
      <Section id="password" className="scroll-mt-20" title={ACCOUNT_COPY.passwordTitle}>
        <ChangePasswordForm username={actor.phone ?? ''} />
      </Section>
      <Section id="notifications" className="scroll-mt-20" title={ACCOUNT_COPY.notificationsTitle}>
        <NotificationsForm key={[Boolean(account.email), account.notifyEmail, account.notifySms, account.notifyPush].join(':')} hasEmail={Boolean(account.email)} notifyEmail={account.notifyEmail} notifySms={account.notifySms} notifyPush={account.notifyPush} hasPhone={Boolean(actor.phone)} />
      </Section>
      <Section id="profile" className="scroll-mt-20" title="Your player profile" description="Helps coaches place you in the right group. Everything here is optional.">
        <PlayerProfileForm player={me} />
      </Section>
      <Section id="delete" className="scroll-mt-20" title="Delete account" description="Cancel upcoming bookings first. Payment records are kept for accounting, without your details.">
        <DeleteAccount />
      </Section>
    </>
  )
}
