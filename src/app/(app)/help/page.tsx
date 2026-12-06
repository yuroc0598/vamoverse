import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { BackLink } from '@/components/back-to-me'
import { HELP_COPY as C, SETTINGS_PAGE_COPY } from '@/lib/format'
import { requireOnboarded } from '@/server/auth/guards'

export default async function HelpPage() {
  await requireOnboarded()
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BackLink href="/settings" label={SETTINGS_PAGE_COPY.title} />
      <h1 className="px-1 text-3xl font-bold">{C.title}</h1>
      {C.topics.map((topic) => (
        <section key={topic.title} aria-label={topic.title}>
          <h2 className="mb-2 px-1 text-sm font-semibold text-muted-foreground">{topic.title}</h2>
          <p className="rounded-2xl border bg-white px-4 py-3 text-sm">{topic.text}</p>
        </section>
      ))}
      <ul className="divide-y overflow-hidden rounded-2xl border bg-white">
        <li>
          <Link href="/help/contact" data-log="help.contactUs" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
            <span className="min-w-0 flex-1 text-sm font-medium">{C.contactTitle}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      </ul>
    </div>
  )
}
