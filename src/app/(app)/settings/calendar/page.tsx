import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CALENDAR_COPY, ME_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { createCalendarFeed } from '@/api/sdk.gen'
import { CalendarSync } from './calendar-sync'

export default async function CalendarSettingsPage() {
  await requireOnboarded()
  const feed = await ask(createCalendarFeed)
  return (
    <EmeraldPage title={CALENDAR_COPY.title} tone="bar" back={<EpBarBack href="/settings" label={ME_COPY.settings} />}>
      <div className="mx-auto w-full max-w-[656px] space-y-5">
        <CalendarSync feed={feed} />
      </div>
    </EmeraldPage>
  )
}
