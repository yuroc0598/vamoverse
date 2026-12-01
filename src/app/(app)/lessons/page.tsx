import { requireProviderPage } from '@/server/auth/guards'
import { OfferingsTabPage } from './tab-page'

export default async function LessonsPage({ searchParams }: { searchParams: Promise<{ schedule?: string }> }) {
  return <OfferingsTabPage actor={await requireProviderPage()} kind="lessons" schedule={(await searchParams).schedule} />
}
