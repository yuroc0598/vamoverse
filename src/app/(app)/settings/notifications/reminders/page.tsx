import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EpList } from '@/components/me-settings/ep-parts'
import { EP } from '@/components/emerald/styles'
import { ME_COPY, NOTIFICATIONS_COPY as C } from '@/lib/format'
import { cn } from '@/lib/utils'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getNotificationPreferences } from '@/api/sdk.gen'
import { settingsBoundary } from '../../boundary'
import { RemindersForm } from './reminders-form'

export default async function RemindersPage() {
  await requireOnboarded()
  const [prefs, boundary] = await Promise.all([ask(getNotificationPreferences, {}), settingsBoundary()])
  return (
    <EmeraldPage title={C.reminders} tone="bar" back={<EpBarBack href="/settings/notifications" label={ME_COPY.notifications} data-log="me.subBack" />}>
      <section aria-label={C.reminders}>
        <div className="rounded-2xl bg-white px-4">
          <EpList split="full">
            {boundary ? <RemindersForm key={boundary} boundary={boundary} reminder24h={prefs.reminder24h} reminder2h={prefs.reminder2h} /> : null}
          </EpList>
        </div>
        <p className={cn('pt-1.5 text-[13px]', EP.text.secondary)}>{C.remindersNote}</p>
      </section>
    </EmeraldPage>
  )
}
