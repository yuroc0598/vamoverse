import Link from 'next/link'
import { SESSION_SCOPE_COPY } from '@/lib/session-scope'

export function ViewClassLink({ offeringId }: { offeringId: string }) {
  return (
    <Link href={`/series/${offeringId}`} className="relative text-sm font-medium after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-['']" style={{ color: '#335C4A' }}>{SESSION_SCOPE_COPY.viewClass} ›</Link>
  )
}
