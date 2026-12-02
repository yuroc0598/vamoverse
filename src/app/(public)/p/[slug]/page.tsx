import type { Metadata } from 'next'
import { orNotFound } from '@/server/auth/guards'
import { runAs } from '@/server/commands/run'
import { ProviderView } from './provider-view'

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { provider } = await orNotFound(runAs(null)('schedule.public', { slug: (await params).slug }))
  const title = `${provider.displayName} · ${provider.offersCoaching ? 'Tennis coach' : 'Paid hitting partner'}`
  const description = provider.headline ?? `Book lessons with ${provider.displayName}${provider.homeArea ? ` in ${provider.homeArea}` : ''}.`
  return { title, description, openGraph: { title, description, type: 'profile' } }
}

export default async function ProviderPublicPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ invite?: string }> }) {
  const { invite } = await searchParams
  return <ProviderView slug={(await params).slug} invite={invite ?? null} />
}
