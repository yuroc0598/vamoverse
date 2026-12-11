"use client"
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { choose } from './choose'
import type { CommandInput, CommandName, CommandOutput } from '@/server/commands/registry'
import { activityHeaders, newId, track } from './activity'

export class CommandError extends Error {
  constructor(message: string, readonly code: string, readonly status: number, readonly details?: { reason?: string } & Record<string, unknown>) {
    super(message)
  }
  get reason(): string | undefined {
    return this.details?.reason
  }
}

export function apiUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '')
  return base ? `${base}${path}` : path
}

export async function call<N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandOutput<N>> {
  const response = await fetch(apiUrl(`/api/commands/${name}`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...activityHeaders(newId()) },
    credentials: 'include',
    body: JSON.stringify(input),
  }).catch((error: unknown) => {
    track('error', 'command.network', { code: 'network', props: { command: name } })
    throw error
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new CommandError(payload.error?.message || 'Something went wrong.', payload.error?.code || 'internal', response.status, payload.error?.details)
  }
  return payload.data as CommandOutput<N>
}

export async function callConfirmingOverlap<N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandOutput<N> | undefined> {
  const fail = (error: unknown) => { toast.error(error instanceof Error ? error.message : 'Something went wrong.'); return undefined }
  let next = { ...input } as Record<string, unknown>
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await call(name, next as CommandInput<N>)
    } catch (error) {
      if (!(error instanceof CommandError)) return fail(error)
      if (error.reason === 'holidays') {
        const picked = await choose(error.message, (error.details?.choices ?? {}) as Partial<Record<'skip' | 'keep', string>>, ['skip', 'keep'])
        if (picked !== 'skip' && picked !== 'keep') return undefined
        next = { ...next, holidays: picked }
      } else if (error.reason === 'overlap_event') {
        const picked = await choose(error.message, (error.details?.choices ?? {}) as Partial<Record<'skip' | 'cancel', string>>, ['skip', 'cancel'])
        if (picked !== 'skip') return undefined
        next = { ...next, skipEventDays: true }
      } else if (error.reason === 'overlap_empty') {
        const picked = await choose(error.message, (error.details?.choices ?? {}) as Partial<Record<'remove' | 'keep' | 'cancel', string>>, ['remove', 'keep', 'cancel'])
        if (picked !== 'remove' && picked !== 'keep') return undefined
        next = { ...next, allowOverlap: true, removeEmpty: picked === 'remove' }
      } else if (error.reason === 'overlap_booked') {
        const picked = await choose(error.message, { move: 'Move anyway', cancel: 'Back' }, ['move', 'cancel'], 'You’re busy then')
        if (picked !== 'move') return undefined
        next = { ...next, allowOverlap: true }
      } else return fail(error)
    }
  }
  return undefined
}

export interface QuietRefusal {
  reason: string
  status?: number
  code?: string
  onRefused?: () => void
}

export function useCommand<N extends CommandName>(name: N, options: { success?: string; quiet?: QuietRefusal } = {}) {
  const [pending, setPending] = useState(false)
  const quietReason = options.quiet?.reason
  const quietStatus = options.quiet?.status
  const quietCode = options.quiet?.code
  const onRefused = options.quiet?.onRefused
  const run = useCallback(async (input: CommandInput<N>, perCall?: { onRefused?: () => void }): Promise<CommandOutput<N> | undefined> => {
    setPending(true)
    try {
      const result = await call(name, input)
      if (options.success) toast.success(options.success)
      return result
    } catch (error) {
      const refused = perCall?.onRefused ?? onRefused
      if (quietReason && refused && error instanceof CommandError && error.reason === quietReason
        && (quietStatus === undefined || error.status === quietStatus) && (quietCode === undefined || error.code === quietCode)) refused()
      else toast.error(error instanceof Error ? error.message : 'Something went wrong.')
      return undefined
    } finally {
      setPending(false)
    }
  }, [name, options.success, quietReason, quietStatus, quietCode, onRefused])
  return { run, pending }
}
