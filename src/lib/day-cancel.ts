import { ApiError } from '@/lib/api'
import type { DayCancelPreview } from '@/api/types.gen'

export function dayCancelBody(reason: string | null, version: string): { reason: string | null; version: string } {
  return { reason, version }
}

export function isVersionChanged(error: unknown): boolean {
  return error instanceof ApiError && error.reason === 'version_changed'
}

export function freshDayPreview(error: unknown): DayCancelPreview | null {
  if (!isVersionChanged(error)) return null
  const preview = (error as ApiError).details.preview as Partial<DayCancelPreview> | null | undefined
  if (!preview || typeof preview.version !== 'string' || typeof preview.dayText !== 'string') return null
  return preview as DayCancelPreview
}
