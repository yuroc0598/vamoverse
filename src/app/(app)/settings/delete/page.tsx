import { redirect } from 'next/navigation'
import { deleteOverviewOf } from '@/lib/delete-overview'
import { maskPhone } from '@/lib/phone'
import { requireOnboarded } from '@/web/guards'
import { ask } from '@/web/ask'
import { listDeleteBlockers } from '@/api/sdk.gen'
import { DeleteVerifyScreen } from './delete-verify-screen'

export default async function DeleteAccountPage() {
  const actor = await requireOnboarded()
  const masked = maskPhone(actor.phone)
  if (!masked) redirect('/settings')
  const overview = deleteOverviewOf(await ask(listDeleteBlockers, {}).catch(() => null))
  return <DeleteVerifyScreen key={actor.userId} overview={overview} maskedPhone={masked} />
}
