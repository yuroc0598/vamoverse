import { requireProviderPage } from '@/server/auth/guards'
import { OfferingsListPage } from './offerings-list'

export default async function LessonsPage() {
  return <OfferingsListPage actor={await requireProviderPage()} kind="lessons" />
}
