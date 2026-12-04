import type { Metadata } from 'next'
import { requireOnboarded } from '@/server/auth/guards'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { resolveAuth } from '@/server/auth/session'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { SearchScreen } from './search-screen'

export const metadata: Metadata = { robots: { index: false }, other: { referrer: 'no-referrer' } }

export default async function ThreadSearchPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, zone] = await Promise.all([params, viewerTimeZone()])
  return <SearchScreen key={`${id}:${chatBoundary ?? ''}`} threadId={id} chatBoundary={chatBoundary} zone={zone} />
}
