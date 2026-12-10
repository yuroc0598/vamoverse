import { BackLink } from '@/components/back-to-me'
import { ME_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CourtsManager } from '../../business/business-forms'

export default async function CoachingCourtsPage() {
  const actor = await requireProviderPage()
  const courts = await runAs(actor)('courts.list', {})
  return (
    <div className="mx-auto max-w-md space-y-3 md:space-y-5">
      <BackLink href="/settings" label={ME_COPY.settings} />
      <h1 className="px-1 text-2xl font-bold">{ME_COPY.homeCourts}</h1>
      <p className="px-1 text-sm text-muted-foreground">These show first when you create a lesson or make time available.</p>
      <CourtsManager courts={courts} />
    </div>
  )
}
