import { SubHeader } from '@/components/hub-rows'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { NotificationsForm } from './notifications-form'

export default async function NotificationSettingsPage() {
  const actor = await requireOnboarded()
  const account = await runAs(actor)('account.get', {})
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.notifications} />
      <NotificationsForm hasEmail={Boolean(account.email)} notifyEmail={account.notifyEmail} notifySms={account.notifySms} notifyPush={account.notifyPush} hasPhone={Boolean(actor.phone)} />
    </>
  )
}
