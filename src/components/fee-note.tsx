import { FEE_COPY, formatMoney } from '@/lib/format'
import type { CardQuote } from '@/api/types.gen'

export function FeeNote({ quote }: { quote: Pick<CardQuote, 'amountCents' | 'processingFeeCents'> }) {
  if (!quote.processingFeeCents) return null
  return (
    <p className="text-center text-xs text-muted-foreground">
      {formatMoney(quote.amountCents)} {FEE_COPY.feeLine.replace('{fee}', formatMoney(quote.processingFeeCents))}
    </p>
  )
}
