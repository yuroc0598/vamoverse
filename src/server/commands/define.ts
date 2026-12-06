import type { z } from 'zod'
import type { Db } from '../db'
import type { Actor } from '../modules/users/accounts'

export type Access = 'public' | 'user' | 'provider' | 'admin'

export type ProviderActor = Actor & { providerId: string }

interface ContextFor<A extends Access> {
  actor: A extends 'public' ? Actor | null : A extends 'provider' ? ProviderActor : Actor
  db: Db
  token?: string | null
  client?: 'app' | 'web'
  userAgent?: string | null
  ip: string | null
  requestId: string
  authKind?: 'web' | 'app' | null
  authSessionKey?: string | null
}

export interface CommandDef<A extends Access = Access, S extends z.ZodType = z.ZodType, R = unknown> {
  summary: string
  access: A
  mutates: boolean
  assistant?: boolean
  verifiedPhone?: 'exempt' | 'required'
  levelGate?: 'exempt'
  chatBoundary?: 'web-session' | 'web-session-if-sent'
  pumpsDelivery?: false
  input: S
  run(ctx: ContextFor<A>, input: z.output<S>): Promise<R>
}

export function command<A extends Access, S extends z.ZodType, R>(def: CommandDef<A, S, R>): CommandDef<A, S, R> {
  return def
}
