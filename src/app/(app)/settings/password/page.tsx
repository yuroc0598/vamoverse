import { redirect } from 'next/navigation'
import { formatPhone, maskPhone } from '@/lib/phone'
import { requireOnboarded } from '@/web/guards'
import { settingsBoundary } from '../boundary'
import { PasswordVerifyScreen } from './password-verify-screen'

export default async function PasswordPage() {
  const [actor, boundary] = await Promise.all([requireOnboarded(), settingsBoundary()])
  const phoneText = formatPhone(actor.phone)
  const masked = maskPhone(actor.phone)
  if (!phoneText || !masked || !boundary) redirect('/settings')
  return <PasswordVerifyScreen key={`${actor.userId}:${boundary}`} maskedPhone={masked} phoneText={phoneText} boundary={boundary} />
}
