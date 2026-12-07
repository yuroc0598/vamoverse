import { describe, expect, it } from 'vitest'
import { PHOTO_COPY } from '@/lib/format'
import { PHOTO_MAX_BYTES, photoFileProblem } from '@/lib/photo-file'

describe('the account photo file check', () => {
  it('accepts an image up to 10 MB', () => {
    expect(photoFileProblem({ type: 'image/jpeg', size: 1 })).toBeNull()
    expect(photoFileProblem({ type: 'image/heic', size: PHOTO_MAX_BYTES })).toBeNull()
  })
  it('refuses a non-image and an oversize file with the existing wording, leaving the old photo alone', () => {
    expect(photoFileProblem({ type: 'application/pdf', size: 10 })).toBe(PHOTO_COPY.notImage)
    expect(photoFileProblem({ type: '', size: 10 })).toBe(PHOTO_COPY.notImage)
    expect(photoFileProblem({ type: 'image/png', size: PHOTO_MAX_BYTES + 1 })).toBe(PHOTO_COPY.tooBig)
  })
})
