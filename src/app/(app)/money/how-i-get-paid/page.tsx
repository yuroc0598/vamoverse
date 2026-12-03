import { BackLink } from '@/components/back-to-me'
import { Section } from '@/components/page'
import { Badge } from '@/components/ui/badge'
import { HOW_I_GET_PAID_COPY as H, MONEY_PAGE_COPY, PAY_HOW_COPY } from '@/lib/format'
import { paidRows } from '@/lib/how-i-get-paid'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { qrSvg } from '@/server/qr-svg'
import { CashSwitch, PayHowForm, QrUpload } from '../../settings/getting-paid/pay-how-forms'
import { PayoutsButton } from '../../settings/payouts/payouts-forms'

function QrImage({ svg, label }: { svg: string; label: string }) {
  return <div role="img" aria-label={label} className="mt-2 w-[9rem] max-w-full rounded-xl border bg-white p-2 [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
}

export default async function HowIGetPaidPage({ searchParams }: { searchParams: Promise<{ returned?: string }> }) {
  const actor = await requireProviderPage()
  const { returned } = await searchParams
  const run = runAs(actor)
  const [settings, paid] = await Promise.all([
    returned ? run('provider.settings', {}).then(async (s) => ({ ...s, ...(await run('payouts.refresh', {})) })) : run('provider.settings', {}),
    run('payHow.get', {}),
  ])
  const rows = paidRows(paid)
  const qr = { venmo: await qrSvg(rows.find((r) => r.id === 'venmo')?.qr), zelle: await qrSvg(rows.find((r) => r.id === 'zelle')?.qr) }
  const cardState = settings.chargesEnabled ? (settings.payoutsEnabled ? MONEY_PAGE_COPY.cardOn : MONEY_PAGE_COPY.cardBankMissing) : settings.stripeAccountId ? MONEY_PAGE_COPY.cardUnfinished : MONEY_PAGE_COPY.cardOff
  const { payHow } = settings
  return (
    <div id="how" className="mx-auto max-w-3xl scroll-mt-20 space-y-6">
      <BackLink href="/money" label={H.back} />
      <div>
        <h1 className="text-3xl font-bold">{H.title}</h1>
        <p className="text-sm text-muted-foreground">{PAY_HOW_COPY.intro}</p>
      </div>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
        {rows.map((r) => (
          <li key={r.id} id={r.id === 'card' || r.id === 'cash' ? r.id : undefined} className="scroll-mt-20 space-y-2 px-4 py-3">
            <div>
              <div className="text-sm font-semibold">{r.title}</div>
              <div className="text-sm text-muted-foreground">{r.summary}</div>
              {(r.id === 'venmo' || r.id === 'zelle') && qr[r.id] && <QrImage svg={qr[r.id]!} label={`${r.title} QR code`} />}
            </div>
            {r.id === 'card' && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{MONEY_PAGE_COPY.cardHelp}</p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Badge variant={settings.chargesEnabled ? 'success' : 'warning'}>{cardState}</Badge>
                  <PayoutsButton connected={settings.chargesEnabled && settings.payoutsEnabled} />
                </div>
              </div>
            )}
            {r.id === 'cash' && (
              <div className="space-y-1">
                <CashSwitch on={payHow.takesCash} label={MONEY_PAGE_COPY.takesCash} />
                {payHow.takesCash && <p className="text-sm text-muted-foreground">{PAY_HOW_COPY.cashNote}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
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
    </div>
  )
}
