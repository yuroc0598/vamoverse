import { SubHeader } from '@/components/hub-rows'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { settingsBoundary } from '../boundary'
import { NotificationsForm } from './notifications-form'

export default async function NotificationSettingsPage() {
  const actor = await requireOnboarded()
  const [account, boundary] = await Promise.all([runAs(actor)('account.get', {}), settingsBoundary()])
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.notifications} />
      <NotificationsForm boundary={boundary} hasEmail={Boolean(account.email)} notifyEmail={account.notifyEmail} notifySms={account.notifySms} notifyPush={account.notifyPush} hasPhone={Boolean(actor.phone)} />
    </>
  )
}
