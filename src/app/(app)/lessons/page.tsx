import { requireProviderPage } from '@/web/guards'
import { OfferingsListPage } from './offerings-list'

export default async function LessonsPage({ searchParams }: { searchParams: Promise<{ type?: string | string[]; year?: string | string[] }> }) {
  const params = await searchParams
  await requireProviderPage()
  return <OfferingsListPage kind="lessons" params={{ type: params.type, year: params.year }} />
}
