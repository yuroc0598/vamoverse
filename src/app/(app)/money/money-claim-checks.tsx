'use client'

import { EP } from '@/components/emerald/styles'
import { cn } from '@/lib/utils'
import type { CommandOutput } from '@/server/commands/registry'
import { ClaimAnswerButtons } from './remind-button'

export type MoneyClaimChecksData = NonNullable<CommandOutput<'money.summary'>['claimChecks']>

export function MoneyClaimChecks({ checks, reload }: { checks: MoneyClaimChecksData | null; reload?: () => Promise<void> }) {
  const standalone = checks?.rows.filter((check) => !check.sharedOrder) ?? []
  if (!checks || !standalone.length) return null
  return (
    <section id="claim-checks" className="scroll-mt-20" aria-label={checks.title}>
      <h2 className={cn('pb-1 text-sm font-semibold', EP.text.secondary)}>{checks.title}</h2>
      <ul className={cn('text-sm', EP.text.title)}>
        {standalone.map((check) => (
          <li key={check.id} className={cn(EP.row, 'flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3')}>
            <span>{check.text}</span>
            <ClaimAnswerButtons checkId={check.id} yesLabel={check.yesLabel} reload={reload} emerald />
          </li>
        ))}
      </ul>
    </section>
  )
}
