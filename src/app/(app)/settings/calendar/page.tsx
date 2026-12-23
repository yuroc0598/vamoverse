import { Section } from '@/components/page'
import { CALENDAR_COPY } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { createCalendarFeed } from '@/api/sdk.gen'
import { CalendarLinks } from './calendar-links'

export default async function CalendarSettingsPage() {
  await requireOnboarded()
  const feed = await ask(createCalendarFeed)
  return (
    <Section title={CALENDAR_COPY.title} description={CALENDAR_COPY.why}>
      <CalendarLinks feed={feed} />
    </Section>
  )
}
