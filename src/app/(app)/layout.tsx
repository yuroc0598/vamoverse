import { AppFrame } from '@/components/layout/app-frame'
import { requireOnboarded } from '@/web/guards'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppFrame actor={await requireOnboarded()}>{children}</AppFrame>
}
