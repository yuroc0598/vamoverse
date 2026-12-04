import { BackLink } from '@/components/back-to-me'
import { HELP_COPY as C } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'

export default async function ContactUsPage() {
  await requireOnboarded()
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/help" label={C.title} />
      <h1 className="px-1 text-3xl font-bold">{C.contactTitle}</h1>
      <p className="rounded-2xl border bg-white px-4 py-3 text-sm text-muted-foreground">{C.contactLine}</p>
    </div>
  )
}
