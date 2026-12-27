import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { COURTS_COPY, ME_COPY } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { listCourts } from '@/api/sdk.gen'
import { CourtsManager } from '../../business/business-forms'

export default async function CoachingCourtsPage() {
  await requireProviderPage()
  const courts = (await ask(listCourts)).items
  return (
    <EmeraldPage title={ME_COPY.homeCourts} tone="bar" back={<EpBarBack href="/settings" label={ME_COPY.settings} />}>
      <div className="mx-auto max-w-md space-y-3 md:space-y-5">
        <p className="px-1 text-[13px] text-emerald-pearl-readable">{COURTS_COPY.topLine}</p>
        <CourtsManager courts={courts} />
      </div>
    </EmeraldPage>
  )
}
