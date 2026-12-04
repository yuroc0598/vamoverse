'use client'

import { Section } from '@/components/page'
import type { CommandOutput } from '@/server/commands/registry'
import { ClaimAnswerButtons } from './remind-button'

export type MoneyClaimChecksData = NonNullable<CommandOutput<'money.summary'>['claimChecks']>

export function MoneyClaimChecks({ checks, reload }: { checks: MoneyClaimChecksData | null; reload?: () => Promise<void> }) {
  const standalone = checks?.rows.filter((check) => !check.sharedOrder) ?? []
  if (!checks || !standalone.length) return null
  return (
    <Section id="claim-checks" className="scroll-mt-20" title={checks.title}>
      <ul className="divide-y text-sm">
        {standalone.map((check) => (
          <li key={check.id} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
            <span>{check.text}</span>
            <ClaimAnswerButtons checkId={check.id} yesLabel={check.yesLabel} noLabel={check.noLabel} reload={reload} />
          </li>
        ))}
      </ul>
    </Section>
  )
}
