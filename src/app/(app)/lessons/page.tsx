import { requireProviderPage } from '@/server/auth/guards'
import { OfferingsListPage } from './offerings-list'

export default async function LessonsPage({ searchParams }: { searchParams?: Promise<{ type?: string | string[]; year?: string | string[] }> } = {}) {
  const params = (await searchParams) ?? {}
  return <OfferingsListPage actor={await requireProviderPage()} kind="lessons" params={{ type: params.type, year: params.year }} />
}
