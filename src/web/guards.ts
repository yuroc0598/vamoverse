import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { currentActor } from './session'
import { AppError, type ErrorCode } from './errors'
import type { SessionAccount } from '@/api/types.gen'

export type ProviderActor = SessionAccount & { providerId: string }

async function currentPath(): Promise<string> {
  return (await headers()).get('x-pathname') || '/today'
}

async function gateAccount(actor: SessionAccount): Promise<void> {
  if (!actor.phoneVerified || actor.next === 'setPassword') redirect(`/login?step=password&next=${encodeURIComponent(await currentPath())}`)
}

export function levelGateApplies(needsRatingOrTier: boolean, setupOpen: boolean | undefined, path: string): boolean {
  if (!needsRatingOrTier) return false
  if (setupOpen && !/^\/(s|series|b)\//.test(path) && !/^\/p\/[^/]+\/book([/?#]|$)/.test(path)) return false
  return true
}

export function appFrameApplies(actor: SessionAccount | null): actor is SessionAccount {
  return Boolean(actor && actor.onboarded && (!actor.needsRatingOrTier || actor.setupOpen) && actor.phoneVerified && actor.next === 'done')
}

async function gateLevel(actor: SessionAccount): Promise<void> {
  if (!actor.onboarded) return
  const path = await currentPath()
  if (levelGateApplies(actor.needsRatingOrTier, actor.setupOpen, path)) redirect(`/level?next=${encodeURIComponent(path)}`)
}

export async function currentVisitor(): Promise<SessionAccount | null> {
  const actor = await currentActor()
  if (actor) {
    await gateAccount(actor)
    if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(await currentPath())}`)
    await gateLevel(actor)
  }
  return actor
}

export async function requireSignedIn(): Promise<SessionAccount> {
  const actor = await currentActor()
  if (!actor) redirect(`/login?next=${encodeURIComponent(await currentPath())}`)
  await gateAccount(actor)
  return actor
}

export async function requireOnboarded(): Promise<SessionAccount> {
  const actor = await requireSignedIn()
  if (!actor.onboarded) redirect(`/onboarding?next=${encodeURIComponent(await currentPath())}`)
  await gateLevel(actor)
  return actor
}

export async function requireProviderPage(): Promise<ProviderActor> {
  const actor = await requireOnboarded()
  if (!actor.providerId) redirect('/settings/business')
  return actor as ProviderActor
}

const NOT_THERE = new Set<ErrorCode>(['not_found', 'bad_request', 'invalid_input'])

export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof AppError && NOT_THERE.has(error.code)) notFound()
    throw error
  }
}

export async function orChatList<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof AppError && (error.code === 'forbidden' || error.code === 'not_found')) redirect('/messages')
    if (error instanceof AppError && NOT_THERE.has(error.code)) notFound()
    throw error
  }
}

export async function orNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof AppError && NOT_THERE.has(error.code)) return null
    throw error
  }
}
