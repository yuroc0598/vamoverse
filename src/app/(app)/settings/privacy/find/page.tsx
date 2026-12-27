import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { PRIVACY_COPY as P, SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount } from '@/api/sdk.gen'
import { settingsBoundary } from '../../boundary'
import { FindYouForm } from './find-you-form'

export default async function FindYouPage() {
  const actor = await requireOnboarded()
  const [account, boundary] = await Promise.all([ask(getAccount, {}), settingsBoundary()])
  return (
    <EmeraldPage title={P.findYou} tone="bar" back={<EpBarBack href="/settings/privacy" label={C.privacy} data-log="me.subBack" />}>
      <FindYouForm key={boundary ?? ''} initial={account.findVisibility} boundary={boundary} isProvider={actor.providerId != null} />
    </EmeraldPage>
  )
}
