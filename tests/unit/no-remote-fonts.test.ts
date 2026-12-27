import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const layout = readFileSync('src/app/layout.tsx', 'utf8')

describe('the website brings its own typeface', () => {
  it('loads no typeface from Google', () => {
    expect(layout).not.toContain('next/font/google')
    expect(layout).not.toContain('fonts.googleapis')
    expect(layout).not.toContain('fonts.gstatic')
  })

  it('keeps the local variable Inter on the body', () => {
    expect(layout).toContain('next/font/local')
    expect(layout).toContain('inter-latin-wght-normal.woff2')
    expect(layout).toContain('inter.className')
  })

  it('lets the notes take the page typeface instead of the library stack', () => {
    expect(readFileSync('src/components/ui/toaster.tsx', 'utf8')).toContain('[font-family:inherit]')
  })
})
