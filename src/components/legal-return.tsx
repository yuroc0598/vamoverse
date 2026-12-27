import { BackLink } from '@/components/back-to-me'
import { SETTINGS_PAGE_COPY } from '@/lib/format'
import { LEGAL_HUB, legalReturnHref } from '@/lib/legal-return'
import { currentActor } from '@/web/session'
import { appFrameApplies } from '@/web/guards'

export async function LegalReturn({ from }: { from: string | string[] | undefined }) {
  const href = legalReturnHref(from)
  if (!href) return null
  const actor = await currentActor()
  if (!appFrameApplies(actor)) return null
  return <BackLink href={href} label={href === LEGAL_HUB ? SETTINGS_PAGE_COPY.termsPrivacy : SETTINGS_PAGE_COPY.title} fromMarker={typeof from === 'string' ? from : null} />
}
