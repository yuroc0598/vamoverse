import Link from 'next/link'
import { StartThreadButton } from '@/components/start-thread-button'
import { SESSION_SCOPE_COPY } from '@/lib/session-scope'

// F3 clinic-date entries: per-date group chat + player-facing series details.
export function SeriesLinks({ sessionId, offeringId, groupChat }: { sessionId: string; offeringId: string | null; groupChat: boolean }) {
  return (
    <>
      {groupChat && (
        <StartThreadButton target={{ sessionId }} label={SESSION_SCOPE_COPY.groupChat} variant="outline" />
      )}
      {offeringId && (
        <Link href={`/series/${offeringId}`} className="block rounded-xl border bg-white p-4 text-center font-medium text-emerald-pearl-emerald-green hover:border-clay-500">{SESSION_SCOPE_COPY.seriesDetails} ›</Link>
      )}
    </>
  )
}
