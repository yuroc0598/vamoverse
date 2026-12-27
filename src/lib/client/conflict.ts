"use client"
import { ApiError } from '@/lib/api'

export function conflictDetails(error: unknown): Record<string, unknown> | null {
  if (error instanceof ApiError && error.code === 'conflict' && error.details && typeof error.details === 'object') return error.details
  return null
}

export function conflictMessage(error: unknown): string | null {
  if (error instanceof Error && conflictDetails(error)) return error.message
  return null
}
