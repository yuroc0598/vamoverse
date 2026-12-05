export function confirmedFlag(read: unknown): boolean | null {
  return typeof read === 'boolean' ? read : null
}

export type NewGroupNameScope = { viewer: string; boundary: string }

export function mayApply(started: NewGroupNameScope, current: NewGroupNameScope & { mounted: boolean }): boolean {
  return current.mounted && started.viewer === current.viewer && started.boundary === current.boundary
}

export type SaveOutcome =
  | { kind: 'confirmed'; value: boolean; error: string | null }
  | { kind: 'unconfirmed' }
  | { kind: 'denied'; message: string }
  | { kind: 'failed'; message: string }

export interface SaveIo {
  write(input: { showNameInNewGroups: boolean; chatBoundary: string }): Promise<unknown>
  read(input: { chatBoundary: string }): Promise<unknown>
}

const GENERIC = 'Something went wrong.'

function statusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('status' in error)) return null
  const status = (error as { status: unknown }).status
  return typeof status === 'number' ? status : null
}

const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : GENERIC)
const isDenied = (error: unknown): boolean => [401, 403, 404].includes(statusOf(error) ?? 0)
const isRefused = (error: unknown): boolean => { const status = statusOf(error); return status !== null && status >= 400 && status < 500 }

async function bound(read: SaveIo['read'], chatBoundary: string): Promise<{ value: boolean } | { denied: string } | null> {
  try {
    const account = await read({ chatBoundary })
    const value = confirmedFlag(typeof account === 'object' && account !== null ? (account as { showNameInNewGroups?: unknown }).showNameInNewGroups : undefined)
    return value === null ? null : { value }
  } catch (error) {
    return isDenied(error) ? { denied: messageOf(error) } : null
  }
}

export async function saveNewGroupName(next: boolean, chatBoundary: string, io: SaveIo): Promise<SaveOutcome> {
  let error: string | null = null
  try {
    await io.write({ showNameInNewGroups: next, chatBoundary })
  } catch (failure) {
    if (isDenied(failure)) return { kind: 'denied', message: messageOf(failure) }
    if (isRefused(failure)) return { kind: 'failed', message: messageOf(failure) }
    error = messageOf(failure)
  }
  const confirmed = await bound(io.read, chatBoundary)
  if (confirmed === null) return { kind: 'unconfirmed' }
  if ('denied' in confirmed) return { kind: 'denied', message: confirmed.denied }
  return { kind: 'confirmed', value: confirmed.value, error }
}
