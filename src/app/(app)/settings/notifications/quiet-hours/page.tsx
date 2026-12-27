import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { ME_COPY, NOTIFICATIONS_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getNotificationPreferences } from '@/api/sdk.gen'
import { settingsBoundary } from '../../boundary'
import { QuietHoursForm } from './quiet-hours-form'

export default async function QuietHoursPage() {
  await requireOnboarded()
  const [prefs, boundary] = await Promise.all([ask(getNotificationPreferences, {}), settingsBoundary()])
  return (
    <EmeraldPage title={C.quiet} tone="bar" back={<EpBarBack href="/settings/notifications" label={ME_COPY.notifications} data-log="me.subBack" />}>
      <section aria-label={C.quiet}>
        {boundary ? <QuietHoursForm key={boundary} boundary={boundary} quietHours={prefs.quietHours} quietFrom={prefs.quietFrom} quietTo={prefs.quietTo} /> : null}
      </section>
    </EmeraldPage>
  )
}
