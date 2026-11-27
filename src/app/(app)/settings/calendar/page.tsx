import { Section } from '@/components/page'
import { CALENDAR_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CalendarLinks } from './calendar-links'

export default async function CalendarSettingsPage() {
  const actor = await requireOnboarded()
  const feed = await runAs(actor)('calendar.feed', {})
  return (
    <Section title={CALENDAR_COPY.title} description={CALENDAR_COPY.why}>
      <CalendarLinks feed={feed} />
    </Section>
  )
}
