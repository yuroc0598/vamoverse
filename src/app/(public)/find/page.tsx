import { FindScreen } from '@/components/find/find-screen'
import { FIND_R4_COPY } from '@/lib/find-r4'
import { currentVisitor } from '@/server/auth/guards'

export const metadata = { title: `${FIND_R4_COPY.title} · Vamoverse` }
export const dynamic = 'force-dynamic'

export default async function FindPage() {
  const visitor = await currentVisitor()
  return <FindScreen signedIn={visitor !== null} />
}
