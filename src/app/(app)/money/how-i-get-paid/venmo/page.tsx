import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { HOW_I_GET_PAID_COPY as H, PAY_HOW_COPY } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSettings } from '@/api/sdk.gen'
import { qrSvg } from '@/web/qr'
import { PayMethodEditor } from '../pay-method-editor'

export default async function EditVenmoPage() {
  await requireProviderPage()
  const settings = await ask(getCoachSettings)
  const { payHow } = settings
  const qr = await qrSvg(payHow.venmoQr)
  return (
    <EmeraldPage title={H.editVenmo} tone="bar" back={<EpBarBack href="/money/how-i-get-paid" label={H.title} />}>
      <div className="mx-auto max-w-md">
        <PayMethodEditor kind="venmo" methodName={PAY_HOW_COPY.venmoTitle} initialValue={payHow.venmoHandle ? `@${payHow.venmoHandle}` : ''} qr={qr} />
      </div>
    </EmeraldPage>
  )
}
