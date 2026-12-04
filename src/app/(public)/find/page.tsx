import { FindScreen } from '@/components/find/find-screen'
import { FIND_R4_COPY } from '@/lib/find-r4'
import { findBoundaryOf, GUEST_FIND_BOUNDARY } from '@/server/auth/find-boundary'
import { currentVisitor } from '@/server/auth/guards'
import { resolveAuth } from '@/server/auth/session'

export const metadata = { title: `${FIND_R4_COPY.title} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function FindPage() {
  const visitor = await currentVisitor()
  const auth = visitor ? await resolveAuth() : null
  const signedIn = visitor !== null && auth !== null
  return <FindScreen signedIn={signedIn} boundary={auth && signedIn ? findBoundaryOf(auth.authSessionKey) : GUEST_FIND_BOUNDARY} />
}
