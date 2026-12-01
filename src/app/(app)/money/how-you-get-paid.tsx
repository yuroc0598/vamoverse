import { Section } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { MONEY_PAGE_COPY, PAY_HOW_COPY } from '@/lib/format'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'
import { CashSwitch, PayHowForm, QrUpload } from '../settings/getting-paid/pay-how-forms'
import { PayoutsButton } from '../settings/payouts/payouts-forms'

export async function HowYouGetPaid({ actor, returned, title }: { actor: ProviderActor; returned: boolean; title: string | null }) {
  const run = runAs(actor)
  const settings = returned ? { ...(await run('provider.settings', {})), ...(await run('payouts.refresh', {})) } : await run('provider.settings', {})
  const { payHow } = settings
  const cardState = settings.chargesEnabled ? (settings.payoutsEnabled ? MONEY_PAGE_COPY.cardOn : MONEY_PAGE_COPY.cardBankMissing) : settings.stripeAccountId ? MONEY_PAGE_COPY.cardUnfinished : MONEY_PAGE_COPY.cardOff
  return (
    <div id="how" className="scroll-mt-20 space-y-6">
      <div>
        {title && <h2 className="text-xl font-bold">{title}</h2>}
        <p className="text-sm text-muted-foreground">{PAY_HOW_COPY.intro}</p>
      </div>
      <Section id="card" className="scroll-mt-20" title={MONEY_PAGE_COPY.cardTitle} description={MONEY_PAGE_COPY.cardHelp}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Badge variant={settings.chargesEnabled ? 'success' : 'warning'}>{cardState}</Badge>
          <PayoutsButton connected={settings.chargesEnabled && settings.payoutsEnabled} />
        </div>
      </Section>
      <Section id="venmo" className="scroll-mt-20" title={PAY_HOW_COPY.venmoTitle}>
        <div className="space-y-4">
          <PayHowForm field="venmoHandle" label={PAY_HOW_COPY.venmoHandleLabel} placeholder={PAY_HOW_COPY.venmoHandlePlaceholder} value={payHow.venmoHandle ? `@${payHow.venmoHandle}` : ''} />
          <QrUpload kind="venmo" label={PAY_HOW_COPY.venmoQrLabel} help={PAY_HOW_COPY.venmoQrHelp} saved={Boolean(payHow.venmoQr)} />
        </div>
      </Section>
      <Section id="zelle" className="scroll-mt-20" title={PAY_HOW_COPY.zelleTitle}>
        <div className="space-y-4">
          <QrUpload kind="zelle" label={PAY_HOW_COPY.zelleQrLabel} help={PAY_HOW_COPY.zelleQrHelp} saved={Boolean(payHow.zelleQr)} />
          <PayHowForm field="zelleContact" label={PAY_HOW_COPY.zelleContactLabel} placeholder="" value={payHow.zelleContact ?? ''} />
        </div>
      </Section>
      <Section id="cash" className="scroll-mt-20" title={MONEY_PAGE_COPY.cashTitle}>
        <div className="space-y-2">
          <CashSwitch on={payHow.takesCash} label={MONEY_PAGE_COPY.takesCash} />
          {payHow.takesCash && <p className="text-sm text-muted-foreground">{PAY_HOW_COPY.cashNote}</p>}
        </div>
      </Section>
    </div>
  )
}
