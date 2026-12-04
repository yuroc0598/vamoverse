import { describe, expect, it } from 'vitest'
import { photoSrc } from '@/lib/photo-src'

const id = 'pho_0123456789abcdef0123456789abcdef'

describe('photo source', () => {
  it('loads only the same-origin photo route, so the session cookie never goes anywhere else', () => {
    expect(photoSrc(`/api/photos/${id}`)).toBe(`/api/photos/${id}`)
    expect(photoSrc(`https://evil.example/api/photos/${id}`)).toBeNull()
    expect(photoSrc(`//evil.example/api/photos/${id}`)).toBeNull()
    expect(photoSrc(`/api/photos/${id}?x=1`)).toBeNull()
    expect(photoSrc(`/api/photos/../${id}`)).toBeNull()
    expect(photoSrc('data:image/png;base64,AAAA')).toBeNull()
    expect(photoSrc('/api/photos/pho_short')).toBeNull()
  })

  it('has no source when there is no photo', () => {
    expect(photoSrc(null)).toBeNull()
    expect(photoSrc(undefined)).toBeNull()
    expect(photoSrc('')).toBeNull()
  })
})
