import Link from 'next/link'
import { Section } from '@/components/page'
import { PAY_HOW_COPY } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { PayHowForm, QrUpload } from './pay-how-forms'

export default async function GettingPaidPage() {
  const actor = await requireProviderPage()
  const settings = await runAs(actor)('provider.settings', {})
  const { payHow } = settings
  return (
    <>
      <p className="text-sm text-muted-foreground">{PAY_HOW_COPY.intro}</p>
      <Section title={PAY_HOW_COPY.venmoTitle}>
        <div className="space-y-4">
          <PayHowForm field="venmoHandle" label={PAY_HOW_COPY.venmoHandleLabel} placeholder={PAY_HOW_COPY.venmoHandlePlaceholder} value={payHow.venmoHandle ? `@${payHow.venmoHandle}` : ''} />
          <QrUpload kind="venmo" label={PAY_HOW_COPY.venmoQrLabel} help={PAY_HOW_COPY.venmoQrHelp} saved={Boolean(payHow.venmoQr)} />
        </div>
      </Section>
      <Section title={PAY_HOW_COPY.zelleTitle}>
        <div className="space-y-4">
          <QrUpload kind="zelle" label={PAY_HOW_COPY.zelleQrLabel} help={PAY_HOW_COPY.zelleQrHelp} saved={Boolean(payHow.zelleQr)} />
          <PayHowForm field="zelleContact" label={PAY_HOW_COPY.zelleContactLabel} placeholder="" value={payHow.zelleContact ?? ''} />
        </div>
      </Section>
      <Section title={PAY_HOW_COPY.cardTitle}>
        {settings.chargesEnabled
          ? <p className="text-sm">{PAY_HOW_COPY.cardConnected}</p>
          : <Link className="text-sm text-court-500 hover:underline" href="/settings/payouts">{PAY_HOW_COPY.cardNotConnected}</Link>}
        <p className="mt-2 text-sm text-muted-foreground">{PAY_HOW_COPY.cashNote}</p>
      </Section>
    </>
  )
}
