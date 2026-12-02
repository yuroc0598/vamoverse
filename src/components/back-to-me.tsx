import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { ME_TABS_COPY } from '@/lib/format'

export function BackToMe() {
  return (
    <Link href="/me" className="-ml-1 inline-flex items-center gap-0.5 text-sm font-medium text-clay-600 hover:underline">
      <ChevronLeft className="h-4 w-4" aria-hidden /> {ME_TABS_COPY.me}
    </Link>
  )
}
