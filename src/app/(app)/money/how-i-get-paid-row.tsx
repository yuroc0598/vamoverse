import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { HOW_I_GET_PAID_COPY as H } from '@/lib/format'
import { paidSubtitle } from '@/lib/how-i-get-paid'
import { cn } from '@/lib/utils'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'

export async function HowIGetPaidRow({ actor }: { actor: ProviderActor }) {
  const paid = await runAs(actor)('payHow.get', {}).catch(() => null)
  const subtitle = paidSubtitle(paid, H.none)
  return (
    <Link href="/money/how-i-get-paid" data-log="money.howIGetPaid" className={cn(EP.row, 'flex min-h-[55px] items-center justify-between gap-3 py-2')}>
      <span className="min-w-0">
        <span className={cn('block text-sm font-semibold', EP.text.title)}>{H.title}</span>
        {subtitle && <span className={cn('block truncate text-xs', EP.text.secondary)}>{subtitle}</span>}
      </span>
      <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.link)} aria-hidden />
    </Link>
  )
}
