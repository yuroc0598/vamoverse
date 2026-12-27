import { EpBarBack, EmeraldPage } from '@/components/emerald/page'
import { IMPORT_COPY, ME_LISTS_COPY } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings } from '@/api/sdk.gen'
import { ImportForm } from './import-form'

export default async function ImportPage() {
  await requireProviderPage()
  const settings = await ask(getCoachSettings)
  const back = settings.offersCoaching ? ME_LISTS_COPY.students : ME_LISTS_COPY.players
  return (
    <EmeraldPage tone="bar" title={IMPORT_COPY.title} back={<EpBarBack href="/students" label={back} />}>
      <div className="mx-auto w-full max-w-2xl rounded-2xl bg-white p-4">
        <ImportForm />
      </div>
    </EmeraldPage>
  )
}
