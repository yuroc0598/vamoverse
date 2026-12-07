import Link from 'next/link'
import { Logo } from '@/components/brand'
import { AppFrame } from '@/components/layout/app-frame'
import { currentActor } from '@/server/auth/session'

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const actor = await currentActor()
  if (actor && actor.onboarded && !actor.needsRatingOrTier && actor.phoneVerified && actor.next === 'done') {
    return <AppFrame actor={actor}><div className="mx-auto max-w-3xl has-[[data-ep-page]]:max-w-none">{children}</div></AppFrame>
  }
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <Logo />
          <Link href={actor ? '/calendar' : '/login'} className="text-sm font-medium hover:underline">{actor ? 'My account' : 'Sign in'}</Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
    </div>
  )
}
