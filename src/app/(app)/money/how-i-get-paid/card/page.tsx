import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { EP } from '@/components/emerald/styles'
import { CARD_PAYOUTS_COPY as C, HOW_I_GET_PAID_COPY as H } from '@/lib/format'
import { cardPayoutsView } from '@/lib/card-payouts'
import { cn } from '@/lib/utils'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { refreshPayouts } from '@/api/sdk.gen'
import { CardPayoutsActions } from './card-actions'

export default async function CardPayoutsPage() {
  await requireProviderPage()
  const status = await ask(refreshPayouts)
  const view = cardPayoutsView(status)
  return (
    <EmeraldPage title={C.title} tone="bar" back={<EpBarBack href="/money/how-i-get-paid" label={H.title} />}>
      <div className="mx-auto max-w-md">
        <dl className="space-y-2 text-[13px]">
          <div className="flex items-baseline justify-between gap-3">
            <dt className={EP.text.secondary}>{C.status}</dt>
            <dd className={cn('font-medium', EP.text.title)}>{view.connected ? C.connected : C.notConnected}</dd>
          </div>
          {view.last4 && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className={EP.text.secondary}>{C.paidTo}</dt>
              <dd className={cn('text-right font-medium', EP.text.title)}>{C.paidToAccount.replace('{last4}', view.last4)}</dd>
            </div>
          )}
        </dl>
        <p className={cn('mt-2 text-[13px]', EP.text.secondary)}>{view.connected ? C.connectedHelp : C.notConnectedHelp}</p>
        <div className="mt-4">
          <CardPayoutsActions connected={view.connected} />
        </div>
      </div>
    </EmeraldPage>
  )
}
