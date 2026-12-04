import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { HOW_I_GET_PAID_COPY as H } from '@/lib/format'
import { paidSubtitle } from '@/lib/how-i-get-paid'
import type { ProviderActor } from '@/server/commands/define'
import { runAs } from '@/server/commands/run'

export async function HowIGetPaidRow({ actor }: { actor: ProviderActor }) {
  const paid = await runAs(actor)('payHow.get', {}).catch(() => null)
  const subtitle = paidSubtitle(paid, H.none)
  return (
    <Link href="/money/how-i-get-paid" data-log="money.howIGetPaid" className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border bg-white px-4 py-3 hover:bg-gray-50">
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{H.title}</span>
        {subtitle && <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}
