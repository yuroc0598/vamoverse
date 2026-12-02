import { Section } from '@/components/page'
import { BackToMe } from '@/components/back-to-me'
import { PUBLIC_EDIT_COPY as C } from '@/lib/format'
import { requireProviderPage } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { CourtsManager } from '../../settings/business/business-forms'
import { CertificationsManager } from '../../settings/business/certifications-form'
import { BioForm } from './bio-form'

export default async function PublicPageEdit() {
  const actor = await requireProviderPage()
  const run = runAs(actor)
  const [settings, courts, certifications] = await Promise.all([run('provider.settings', {}), run('courts.list', {}), run('certifications.list', {})])
  const hittingOnly = settings.offersHitting && !settings.offersCoaching
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackToMe />
      <h1 className="px-1 text-2xl font-bold">{C.title}</h1>
      <section id="bio" aria-label={C.bio} className="scroll-mt-20 rounded-2xl border bg-white p-5 shadow-sm">
        <BioForm bio={settings.bio ?? ''} />
      </section>
      <Section id="courts" className="scroll-mt-20" title={hittingOnly ? C.courts : C.where}>
        <CourtsManager courts={courts} />
      </Section>
      {!hittingOnly && (
        <Section id="certifications" className="scroll-mt-20" title={C.certifications}>
          <CertificationsManager certifications={certifications} />
        </Section>
      )}
    </div>
  )
}
