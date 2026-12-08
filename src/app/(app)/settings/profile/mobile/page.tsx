import { redirect } from 'next/navigation'
import { formatPhone } from '@/lib/phone'
import { MY_PAGE_ORIGIN } from '@/lib/my-page'
import { PROFILE_PATH } from '@/lib/profile-leaves'
import { requireOnboarded } from '@/server/auth/guards'
import { settingsBoundary } from '../../boundary'
import { MobileChangeScreen } from './mobile-change-screen'

export default async function MobileChangePage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const actor = await requireOnboarded()
  const { from } = await searchParams
  const profileHref = from === MY_PAGE_ORIGIN ? `${PROFILE_PATH}?from=${MY_PAGE_ORIGIN}` : PROFILE_PATH
  const [phoneText, boundary] = [formatPhone(actor.phone), await settingsBoundary()]
  if (!phoneText || !boundary) redirect(profileHref)
  return <MobileChangeScreen key={`${actor.userId}:${boundary}`} hasPassword={actor.hasPassword} currentPhoneText={phoneText} profileHref={profileHref} originalPhone={actor.phone} accountId={actor.userId} boundary={boundary} />
}
