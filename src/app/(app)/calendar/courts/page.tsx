import { calendarCourtsReturnHref } from '@/lib/calendar-courts'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachNav, listCourts } from '@/api/sdk.gen'
import { CourtsManager } from '../../settings/business/business-forms'
import { CourtsHeader } from './courts-header'

type Params = { view?: string | string[]; date?: string | string[]; who?: string | string[] }

export default async function CalendarCourtsPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireProviderPage()
  const [nav, courts, params] = await Promise.all([ask(getCoachNav), ask(listCourts), searchParams])
  return (
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <CourtsHeader href={calendarCourtsReturnHref({ view: params.view, date: params.date, who: params.who }, nav.today)} />
      <CourtsManager courts={courts.items} />
    </div>
  )
}
