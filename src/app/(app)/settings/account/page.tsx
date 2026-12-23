import { requireOnboarded } from '@/web/guards'
import { LegacyAccountAnchor } from './legacy-anchor'

export default async function AccountSettingsPage() {
  await requireOnboarded()
  return <LegacyAccountAnchor />
}
