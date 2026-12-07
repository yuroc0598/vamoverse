import { redirect } from 'next/navigation'
import { safeNext } from '@/lib/navigation'
import { currentActor } from '@/server/auth/session'
import { devCodes } from '@/server/config'
import { LoginForm } from './login-form'

export const metadata = { title: 'Sign in · Vamoverse' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const params = await searchParams
  const next = safeNext(params.next)
  const actor = await currentActor()
  if (actor && actor.next === 'setup') redirect(`/onboarding?next=${encodeURIComponent(next)}`)
  if (actor && actor.next === 'done') redirect(next)
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8f5f3] px-5 py-9">
      <div className="w-full max-w-[400px] rounded-[22px] border border-[#e9e1dc] bg-white p-8 shadow-[0_15px_52px_-28px_rgba(116,84,64,0.31)]">
        <LoginForm next={next} dev={devCodes()} />
      </div>
    </main>
  )
}
