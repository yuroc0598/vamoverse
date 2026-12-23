import { SubHeader } from '@/components/hub-rows'
import { ME_COPY, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'
import { settingsBoundary } from '../boundary'
import { NotificationsForm } from './notifications-form'

export default async function NotificationSettingsPage() {
  const actor = await requireOnboarded()
  const [account, boundary] = await Promise.all([ask(getAccount, {}), settingsBoundary()])
  return (
    <>
      <SubHeader href="/settings" back={SETTINGS_PAGE_COPY.title} title={ME_COPY.notifications} />
      <NotificationsForm boundary={boundary} hasEmail={Boolean(account.email)} notifyEmail={account.notifyEmail} notifySms={account.notifySms} notifyPush={account.notifyPush} hasPhone={Boolean(actor.phone)} />
    </>
  )
}
