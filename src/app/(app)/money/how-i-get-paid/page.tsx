import Link from 'next/link'
import { EmeraldPage, EpBarBack } from '@/components/emerald/page'
import { CARD_PAYOUTS_COPY, HOW_I_GET_PAID_COPY as H, MONEY_PAGE_COPY } from '@/lib/format'
import { paidRows, venmoSecondLine, type PaidRow } from '@/lib/how-i-get-paid'
import { requireProviderPage } from '@/web/guards'
import { loadHowIGetPaid } from './load'
import { CashRowSwitch } from './cash-switch'

const EDIT_HREF = { venmo: '/money/how-i-get-paid/venmo', zelle: '/money/how-i-get-paid/zelle', card: '/money/how-i-get-paid/card' } as const

export default async function HowIGetPaidPage({ searchParams }: { searchParams: Promise<{ returned?: string }> }) {
  await requireProviderPage()
  const { returned } = await searchParams
  const { settings, paid } = await loadHowIGetPaid(Boolean(returned))
  const rows = paidRows(paid)
  const { payHow } = settings
  const title = (r: PaidRow): string => r.id === 'cash' ? MONEY_PAGE_COPY.cashTitle : r.title
  const second = (r: PaidRow): string => r.id === 'venmo'
    ? venmoSecondLine(r.summary, payHow.venmoHandle, payHow.venmoQr)
    : r.id === 'cash'
      ? H.cashAtCourt
      : r.summary
  return (
    <EmeraldPage title={H.title} tone="bar" back={<EpBarBack href="/money" label={H.back} />}>
      <div className="mx-auto max-w-md">
        <ul className="divide-y divide-[#E4E8E6] overflow-hidden rounded-2xl bg-white">
          {rows.map((r) => (
            <li key={r.id} id={r.id} className="flex min-h-[64px] scroll-mt-20 items-center justify-between gap-3 px-4 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[16px] font-medium text-[#1D2124]">{title(r)}</span>
                <span className="block truncate text-[13px] text-[#61686B]">{second(r)}</span>
              </span>
              {r.id === 'cash'
                ? <CashRowSwitch on={payHow.takesCash} />
                : (
                  <Link href={EDIT_HREF[r.id]} aria-label={`${CARD_PAYOUTS_COPY.edit} ${title(r)}`} className="flex min-h-11 shrink-0 items-center">
                    <span className="flex h-9 items-center rounded-full bg-clay-50 px-4 text-[15px] font-semibold text-clay-700">{CARD_PAYOUTS_COPY.edit}</span>
                  </Link>
                )}
            </li>
          ))}
        </ul>
      </div>
    </EmeraldPage>
  )
}
