import { ME_PROFILE_COPY, PROFILE_COPY as C } from '@/lib/format'
import { requireProviderPage } from '@/web/guards'
import { ask } from '@/web/ask'
import { listCertifications } from '@/api/sdk.gen'
import { ProfileShell } from '../profile-shell'
import { CertificationsManager } from '../../business/certifications-form'

export default async function CredentialsPage() {
  await requireProviderPage()
  const certifications = await ask(listCertifications).then((answer) => answer.items)
  return (
    <ProfileShell title={C.credentials} backHref="/settings/profile" backLabel={ME_PROFILE_COPY.editProfile}>
      <CertificationsManager certifications={certifications} />
    </ProfileShell>
  )
}
