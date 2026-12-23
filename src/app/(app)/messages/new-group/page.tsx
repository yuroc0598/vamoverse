import { notFound } from 'next/navigation'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { chatBoundaryOf } from '@/web/boundaries'
import { requireOnboarded } from '@/web/guards'
import { resolveAuth } from '@/web/session'
import { NewGroup } from './new-group'

export const dynamic = 'force-dynamic'

export default async function NewGroupPage() {
  const actor = await requireOnboarded()
  if (!adultGroupsCreationEnabled()) notFound()
  const auth = await resolveAuth()
  const boundary = auth?.kind === 'web' ? chatBoundaryOf(auth.authSessionKey) : null
  return <NewGroup viewer={actor.userId} boundary={boundary} />
}
