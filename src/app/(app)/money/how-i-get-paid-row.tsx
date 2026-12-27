import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { EP } from '@/components/emerald/styles'
import { HOW_I_GET_PAID_COPY as H } from '@/lib/format'
import { paidSubtitle } from '@/lib/how-i-get-paid'
import { cn } from '@/lib/utils'
import { ask } from '@/web/ask'
import { getPayMethods } from '@/api/sdk.gen'

export async function HowIGetPaidRow() {
  const paid = await ask(getPayMethods).catch(() => null)
  const subtitle = paidSubtitle(paid, H.none)
  return (
    <Link href="/money/how-i-get-paid" data-log="money.howIGetPaid" className="flex min-h-[55px] items-center justify-between gap-3 rounded-2xl border border-[#E4E8E6] bg-white px-4 py-2">
      <span className="min-w-0">
        <span className={cn('block text-sm font-semibold', EP.text.title)}>{H.title}</span>
        {subtitle && <span className={cn('block truncate text-xs', EP.text.secondary)}>{subtitle}</span>}
      </span>
      <ChevronRight className={cn('h-4 w-4 shrink-0', EP.text.link)} aria-hidden />
    </Link>
  )
}
