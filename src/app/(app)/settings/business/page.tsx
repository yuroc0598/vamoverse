import Link from 'next/link'
import type { ReactNode } from 'react'
import { BackLink, BackToMe } from '@/components/back-to-me'
import { CoachSetupCard } from '@/components/coach-setup-card'
import { Section } from '@/components/page'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { getAccount, getCoachSettings, getCoachSetup, getCoachSetupSteps, getHours, getPayMethods, listCertifications, listCourts } from '@/api/sdk.gen'
import { appUrl } from '@/web/config'
import { MY_PAGE_COPY } from '@/lib/format'
import { MY_PAGE_PATH, setupFromMyPage, startCoachingEligible } from '@/lib/my-page'
import { safeNext } from '@/lib/navigation'
import { BusinessForm, ProviderSetupForm } from './business-forms'
import { CancelStep, OfferStep, OfferingsEntry, PayStep, ProfileStep } from './offerings-flow'
import { STEP_ORDER, type OfferingKind, type OfferingStep } from '@/lib/offerings'
import { HoursStep } from './offerings-hours'
import { SafetyForm } from './safety-form'

export default async function BusinessSettingsPage({ searchParams }: { searchParams: Promise<{ welcome?: string; next?: string; from?: string | string[]; for?: string; step?: string }> }) {
  const actor = await requireOnboarded()
  const params = await searchParams
  const welcome = params.welcome
  const back = params.next ? safeNext(params.next) : null
  const framed = (header: ReactNode, content: ReactNode) => (
    <div className="space-y-4">{header}<div className="space-y-6">{content}</div></div>
  )
  if (!actor.providerId) {
    const fromMyPage = setupFromMyPage(params) && startCoachingEligible(actor)
    return framed(fromMyPage ? <BackLink href={MY_PAGE_PATH} label={MY_PAGE_COPY.title} /> : <BackToMe />, (
      <Section title="Coach or offer paid hitting" description="Run lessons and paid hitting sessions; get paid automatically.">
        <ProviderSetupForm />
      </Section>
    ))
  }
  if (welcome) {
    const settings = await ask(getCoachSettings)
    const forOffering: OfferingKind = params.for === 'hitter' || (params.for !== 'coach' && !settings.offersCoaching) ? 'hitter' : 'coach'
    const step = (STEP_ORDER as string[]).includes(params.step ?? '') ? (params.step as OfferingStep) : null
    if (!step) {
      const steps = await ask(getCoachSetupSteps)
      return <OfferingsEntry settings={settings} steps={steps} next={back} />
    }
    if (step === 'hours') {
      const [state, courts] = await Promise.all([ask(getHours), ask(listCourts).then((c) => c.items)])
      return <HoursStep forOffering={forOffering} state={state} courts={courts} next={back} />
    }
    if (step === 'pay') {
      const pay = await ask(getPayMethods)
      return <PayStep pay={pay} cardOn={settings.chargesEnabled} next={back} forOffering={forOffering} />
    }
    if (step === 'cancel') return <CancelStep settings={settings} next={back} forOffering={forOffering} />
    if (step === 'page') {
      const [certs, account] = await Promise.all([ask(listCertifications).then((c) => c.items), ask(getAccount)])
      return <ProfileStep forOffering={forOffering} settings={settings} certs={certs} displayName={account.displayName} photoUrl={account.photoUrl} next={back} />
    }
    return <OfferStep forOffering={forOffering} settings={settings} next={back} />
  }
  const [settings, setup] = await Promise.all([ask(getCoachSettings), ask(getCoachSetup)])
  const publicUrl = `${appUrl()}/p/${settings.slug}`
  return framed(<BackToMe />, (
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
      <Section id="safety" className="scroll-mt-20" title="Safety check for junior lessons" description="Required before you can offer lessons for players under 18. Parents see a verified badge on your page.">
        <SafetyForm status={settings.safetyStatus} />
      </Section>
    </>
  ))
}
