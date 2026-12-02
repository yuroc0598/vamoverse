import { requireProviderPage } from '@/server/auth/guards'
import { OfferingsListPage } from '../lessons/offerings-list'

export default async function HittingPage() {
  return <OfferingsListPage actor={await requireProviderPage()} kind="hitting" />
}
