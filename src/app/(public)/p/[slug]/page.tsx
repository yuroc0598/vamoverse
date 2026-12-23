import type { Metadata } from 'next'
import { orNotFound } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSchedule } from '@/api/sdk.gen'
import { ProviderView } from './provider-view'
import { BackLink } from '@/components/back-to-me'
import { backTo, safeFrom } from '@/lib/back'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { provider } = await orNotFound(ask(getCoachSchedule, { path: { slug: (await params).slug } }))
  const title = `${provider.displayName} · ${provider.offersCoaching ? 'Tennis coach' : 'Paid hitting partner'}`
  const description = provider.headline ?? `Book lessons with ${provider.displayName}${provider.homeArea ? ` in ${provider.homeArea}` : ''}.`
  return { title, description, openGraph: { title, description, type: 'profile' } }
}

export default async function ProviderPublicPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ invite?: string; from?: string }> }) {
  const { invite, from } = await searchParams
  const back = safeFrom(from) ? backTo(from, { href: '/find', label: '' }) : null
  return (
    <>
      {back && <div className="mb-4"><BackLink href={back.href} label={back.label} /></div>}
      <ProviderView slug={(await params).slug} invite={invite ?? null} />
    </>
  )
}
