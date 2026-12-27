import type { Metadata } from 'next'
import { orNotFound, requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listMessages } from '@/api/sdk.gen'
import { chatBoundaryOf } from '@/web/boundaries'
import { resolveAuth } from '@/web/session'
import { viewerTimeZone } from '@/lib/viewer-time-zone'
import { SearchScreen } from './search-screen'

export const metadata: Metadata = { robots: { index: false }, referrer: 'no-referrer' }

export default async function ThreadSearchPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOnboarded()
  const auth = await resolveAuth()
  const chatBoundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  const [{ id }, zone] = await Promise.all([params, viewerTimeZone()])
  const { thread } = await orNotFound(ask(listMessages, { path: { threadId: id }, query: { limit: 1 }, headers: { 'X-Page-Session': chatBoundary } }))
  return <SearchScreen key={`${id}:${chatBoundary ?? ''}`} threadId={id} threadTitle={thread.title} chatBoundary={chatBoundary} zone={zone} />
}
