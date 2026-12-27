import { FindScreen } from '@/components/find/find-screen'
import { FIND_R4_COPY, todayCivil } from '@/lib/find-r4'
import { findStartOf } from '@/lib/find-start'
import { findBoundaryOf, GUEST_FIND_BOUNDARY } from '@/web/boundaries'
import { currentVisitor } from '@/web/guards'
import { resolveAuth } from '@/web/session'

export const metadata = { title: `${FIND_R4_COPY.title} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function FindPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const visitor = await currentVisitor()
  const auth = visitor ? await resolveAuth() : null
  const signedIn = visitor !== null && auth !== null
  return <FindScreen signedIn={signedIn} boundary={auth && signedIn ? findBoundaryOf(auth.authSessionKey) : GUEST_FIND_BOUNDARY} today={todayCivil()} start={findStartOf(await searchParams, signedIn)} />
}
