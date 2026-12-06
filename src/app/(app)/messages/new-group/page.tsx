import { notFound } from 'next/navigation'
import { adultGroupsCreationEnabled } from '@/lib/adult-groups-ui'
import { requireOnboarded } from '@/server/auth/guards'
import { NewGroup } from './new-group'

export const dynamic = 'force-dynamic'

export default async function NewGroupPage() {
  const actor = await requireOnboarded()
  if (!adultGroupsCreationEnabled()) notFound()
  return <NewGroup viewer={actor.userId} />
}
