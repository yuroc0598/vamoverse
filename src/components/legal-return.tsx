import { BackLink } from '@/components/back-to-me'
import { SETTINGS_PAGE_COPY } from '@/lib/format'
import { legalReturnHref } from '@/lib/legal-return'
import { currentActor } from '@/server/auth/session'

export async function LegalReturn({ from }: { from: string | string[] | undefined }) {
  const href = legalReturnHref(from)
  if (!href) return null
  const actor = await currentActor()
  if (!(actor && actor.onboarded && !actor.needsRatingOrTier && actor.phoneVerified && actor.next === 'done')) return null
  return <BackLink href={href} label={SETTINGS_PAGE_COPY.termsPrivacy} />
}
