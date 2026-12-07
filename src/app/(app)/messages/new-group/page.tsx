import { notFound } from 'next/navigation'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { chatBoundaryOf } from '@/server/auth/chat-boundary'
import { requireOnboarded } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'
import { NewGroup } from './new-group'

export const dynamic = 'force-dynamic'

export default async function NewGroupPage() {
  const actor = await requireOnboarded()
  if (!adultGroupsCreationEnabled()) notFound()
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  return <NewGroup viewer={actor.userId} boundary={boundary} />
}
