import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { AppError } from '../errors'
import type { ProviderActor } from '../commands/define'
import type { Actor } from '../modules/users/accounts'
import { currentActor } from './session'

async function currentPath(): Promise<string> {
  return (await headers()).get('x-pathname') || '/today'
}

async function requireSession(): Promise<Actor> {
  const actor = await currentActor()
  if (!actor) redirect(`/login?next=${encodeURIComponent(await currentPath())}`)
  return actor
}

async function gateAccount(actor: Actor): Promise<void> {
  if (!actor.phoneVerified || actor.next === 'setPassword') redirect(`/login?step=password&next=${encodeURIComponent(await currentPath())}`)
}

async function gateLevel(actor: Actor): Promise<void> {
  if (actor.onboarded && actor.needsRatingOrTier) redirect(`/level?next=${encodeURIComponent(await currentPath())}`)
}

export async function requireSignedIn(): Promise<Actor> {
  const actor = await requireSession()
  await gateAccount(actor)
  return actor
}

export async function currentVisitor(): Promise<Actor | null> {
  const actor = await currentActor()
  if (actor) {
    await gateAccount(actor)
    if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(await currentPath())}`)
    await gateLevel(actor)
  }
  return actor
}

export async function requireOnboarded(): Promise<Actor> {
  const actor = await requireSignedIn()
  if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(await currentPath())}`)
  if (actor.needsRatingOrTier) redirect(`/level?next=${encodeURIComponent(await currentPath())}`)
  return actor
}

export async function requireProviderPage(): Promise<ProviderActor> {
  const actor = await requireOnboarded()
  if (!actor.providerId) redirect('/settings/business')
  return actor as ProviderActor
}

export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof AppError && (error.code === 'not_found' || error.code === 'bad_request')) notFound()
    throw error
  }
}
