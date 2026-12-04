import { FileText, Lock } from 'lucide-react'
import { SETTINGS_PAGE_COPY as C } from '@/lib/format'
import { HubBlock, HubItem, HubRow, SubHeader } from '@/components/hub-rows'
import { requireOnboarded } from '@/server/auth/guards'

export default async function LegalPage() {
  await requireOnboarded()
  return (
    <div className="space-y-3">
      <SubHeader href="/settings" back={C.title} title={C.termsPrivacy} />
      <HubBlock>
        <HubItem><HubRow href="/terms" icon={FileText} title={C.terms} chevron dataLog="settings.terms" /></HubItem>
        <HubItem><HubRow href="/privacy" icon={Lock} title={C.privacy} chevron dataLog="settings.privacy" /></HubItem>
      </HubBlock>
    </div>
  )
}
