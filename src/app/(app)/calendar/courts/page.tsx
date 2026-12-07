import { calendarCourtsReturnHref } from '@/lib/calendar-courts'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CourtsManager } from '../../settings/business/business-forms'
import { CourtsHeader } from './courts-header'

type Params = { view?: string | string[]; date?: string | string[]; who?: string | string[] }

export default async function CalendarCourtsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [nav, courts, params] = await Promise.all([run('coach.nav', {}), run('courts.list', {}), searchParams])
  return (
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <CourtsHeader href={calendarCourtsReturnHref({ view: params.view, date: params.date, who: params.who }, nav.today)} />
      <CourtsManager courts={courts} />
    </div>
  )
}
