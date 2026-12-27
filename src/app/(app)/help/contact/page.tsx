import { BackLink } from '@/components/back-to-me'
import { HELP_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/web/guards'
import { ContactForm } from './contact-form'

export default async function ContactUsPage() {
  await requireOnboarded()
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/help" label={C.title} />
      <h1 className="px-1 text-3xl font-bold">{C.contactFormTitle}</h1>
      <div className="rounded-2xl border bg-white px-4 py-3">
        <ContactForm />
      </div>
    </div>
  )
}
