import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EpList, EpRow, EpSection } from '@/components/me-settings/ep-parts'
import { ME_COPY, NOTIFICATIONS_COPY as C, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getNotificationPreferences } from '@/api/sdk.gen'
import { settingsBoundary } from '../boundary'
import { ActivitySwitches, DeliverySwitches } from './notifications-form'

function remindersValue(reminder24h: boolean, reminder2h: boolean): string {
  if (reminder24h && reminder2h) return C.both
  if (reminder24h) return C.dayBefore
  if (reminder2h) return C.twoHours
  return C.off
}

export default async function NotificationSettingsPage() {
  const actor = await requireOnboarded()
  const [account, prefs, boundary] = await Promise.all([ask(getAccount, {}), ask(getNotificationPreferences, {}), settingsBoundary()])
  return (
    <EmeraldPage title={ME_COPY.notifications} tone="bar" back={<EpBarBack href="/settings" label={SETTINGS_PAGE_COPY.title} data-log="me.subBack" />}>
      <div data-settings-notifications className="space-y-5">
        <EpSection title={C.delivery}>
          <div className="rounded-2xl bg-white px-4">
            <EpList split="full">
              <DeliverySwitches key={boundary ?? ''} boundary={boundary} hasEmail={Boolean(account.email)} notifyEmail={account.notifyEmail} notifySms={account.notifySms} notifyPush={account.notifyPush} hasPhone={Boolean(actor.phone)} />
            </EpList>
          </div>
        </EpSection>
        <EpSection title={C.activity}>
          <div className="rounded-2xl bg-white px-4">
            <EpList split="full">
              <ActivitySwitches key={boundary ?? ''} boundary={boundary} activity={{ messages: prefs.messages, groupUpdates: prefs.groupUpdates, bookings: prefs.bookings, payments: prefs.payments, invites: prefs.invites }} />
            </EpList>
          </div>
        </EpSection>
        <EpSection title={C.timing}>
          <div className="rounded-2xl bg-white px-4">
            <EpList split="full">
              <li><EpRow href="/settings/notifications/reminders" title={C.reminders} value={remindersValue(prefs.reminder24h, prefs.reminder2h)} chevron dataLog="notifications.reminders" /></li>
              <li><EpRow href="/settings/notifications/quiet-hours" title={C.quiet} value={prefs.quietHours ? C.on : C.off} chevron dataLog="notifications.quietHours" /></li>
            </EpList>
          </div>
        </EpSection>
      </div>
    </EmeraldPage>
  )
}
