import { requireProviderPage } from '@/server/auth/guards'
import { OfferingsTabPage } from '../lessons/tab-page'

export default async function HittingPage({ searchParams }: { searchParams: Promise<{ schedule?: string }> }) {
  return <OfferingsTabPage actor={await requireProviderPage()} kind="hitting" schedule={(await searchParams).schedule} />
}
