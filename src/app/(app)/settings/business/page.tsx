import Link from 'next/link'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { Section } from '@/components/page'
import { requireOnboarded } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { appUrl } from '@/server/config'
import { safeNext } from '@/lib/navigation'
import { BusinessForm, CourtsManager, ProviderSetupForm } from './business-forms'
import { CertificationsManager } from './certifications-form'
import { SafetyForm } from './safety-form'

export default async function BusinessSettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; next?: string }> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const welcome = params.welcome
  const back = params.next ? safeNext(params.next) : null
  if (!actor.providerId) {
    return (
      <Section title="Coach or offer paid hitting" description="Run lessons and paid hitting sessions; get paid automatically.">
        <ProviderSetupForm />
      </Section>
    )
  }
  const run = runAs(actor)
  const [settings, courts, certifications, setup] = await Promise.all([run('provider.settings', {}), run('courts.list', {}), run('certifications.list', {}), run('coach.setup', {})])
  const publicUrl = `${appUrl()}/p/${settings.slug}`
  return (
    <>
      {welcome && (
        <p className="rounded-xl bg-green-50 p-4 text-sm text-green-900">
          {back
            ? <>Welcome! Set your rates and cancellation policy, then save to go back to the page you were on.</>
            : <>Welcome! Set your rates and cancellation policy once, then <Link className="underline" href="/money#card">connect payouts</Link> to take payments.</>}
        </p>
      )}
      {setup && <CoachSetupCard setup={setup} />}
      <Section title="Your public page" description="Share this link anywhere: players can book and pay without downloading anything.">
        <a href={publicUrl} className="break-all text-sm font-medium text-court-500 underline">{publicUrl}</a>
      </Section>
      <Section id="profile" className="scroll-mt-20" title="Business settings" description="Rates fill in automatically when you add lessons. Policies are shown to players before they book.">
        <BusinessForm settings={settings} back={back} />
      </Section>
      <Section id="courts" className="scroll-mt-20" title="Your courts" description="Save the courts you use so lessons, reminders, and directions are one tap.">
        <CourtsManager courts={courts} />
      </Section>
      <Section id="certifications" className="scroll-mt-20" title="Certifications" description="USPTA, PTR, USTA High Performance… Shown on your public page as self-reported. We’ll remind you 30 days before one expires.">
        <CertificationsManager certifications={certifications} />
      </Section>
      <Section id="safety" className="scroll-mt-20" title="Safety check for junior lessons" description="Required before you can offer lessons for players under 18. Parents see a verified badge on your page.">
        <SafetyForm status={settings.safetyStatus} />
      </Section>
    </>
  )
}
