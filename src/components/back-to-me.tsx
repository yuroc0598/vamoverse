import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { ME_TABS_COPY } from '@/lib/format'

export function BackLink({ href, label, prefetch }: { href: string; label: string; prefetch?: boolean }) {
  return (
    <Link href={href} prefetch={prefetch} className="-my-2 -ml-1 flex min-h-11 w-fit items-center gap-0.5 pr-3 text-sm font-medium text-clay-600 hover:underline">
      <ChevronLeft className="h-4 w-4" aria-hidden /> {label}
    </Link>
  )
}

export function BackToMe() {
  return <BackLink href="/me" label={ME_TABS_COPY.me} />
}
