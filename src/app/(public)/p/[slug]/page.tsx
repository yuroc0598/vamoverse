import type { Metadata } from 'next'
import { orNotFound } from '@/web/guards'
import { ask } from '@/web/ask'
import { getCoachSchedule } from '@/api/sdk.gen'
import { ProviderView } from './provider-view'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { provider } = await orNotFound(ask(getCoachSchedule, { path: { slug: (await params).slug } }))
  const title = `${provider.displayName} · ${provider.offersCoaching ? 'Tennis coach' : 'Paid hitting partner'}`
  const description = provider.headline ?? `Book lessons with ${provider.displayName}${provider.homeArea ? ` in ${provider.homeArea}` : ''}.`
  return { title, description, openGraph: { title, description, type: 'profile' } }
}

export default async function ProviderPublicPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ invite?: string; from?: string; for?: string; pack?: string; payment?: string }> }) {
  const { invite, from, for: forParam, pack, payment } = await searchParams
  return <ProviderView slug={(await params).slug} invite={invite ?? null} from={from ?? null} forParam={forParam ?? null} packParam={pack ?? null} paymentParam={payment ?? null} />
}
