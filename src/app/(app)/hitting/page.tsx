import { requireProviderPage } from '@/web/guards'
import { OfferingsListPage } from '../lessons/offerings-list'

export default async function HittingPage() {
  await requireProviderPage()
  return <OfferingsListPage kind="hitting" />
}
