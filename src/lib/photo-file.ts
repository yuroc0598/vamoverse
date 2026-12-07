import { PHOTO_COPY } from '@/lib/format'

export const PHOTO_MAX_BYTES = 10 * 1024 * 1024

export function photoFileProblem(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith('image/')) return PHOTO_COPY.notImage
  return file.size > PHOTO_MAX_BYTES ? PHOTO_COPY.tooBig : null
}
