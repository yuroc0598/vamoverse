import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ImportForm, importCountText, importSaveLabel, previewCountText } from '@/app/(app)/students/import/import-form'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))

describe('Import contacts', () => {
  it('counts ready and missing lines the way E1 reads them', () => {
    expect(importCountText(3, 1)).toBe('3 ready · 1 missing a name, or a valid number or email')
    expect(importCountText(1, 0)).toBe('1 ready')
    expect(importCountText(0, 2)).toBe('0 ready · 2 missing a name, or a valid number or email')
  })

  it('reads the server preview as ready, repeated, incomplete and already invited', () => {
    const of = (ready: number, repeated: number, skipped: string[], already: number) => ({ rows: [], skipped, ready, repeated, already })
    expect(previewCountText(of(3, 1, ['x'], 0))).toBe('3 ready · 1 repeated · 1 missing a name, or a valid number or email')
    expect(previewCountText(of(2, 0, [], 1))).toBe('2 ready · 1 already invited')
    expect(previewCountText(of(1, 0, [], 0))).toBe('1 ready')
  })

  it('labels Save with the count, singular for one and plain for none', () => {    expect(importSaveLabel(3, false)).toBe('Save 3 invites')
    expect(importSaveLabel(1, false)).toBe('Save 1 invite')
    expect(importSaveLabel(0, false)).toBe('Save invites')
    expect(importSaveLabel(3, true)).toBe('Saving…')
  })

  it('renders the field, the hint, the caption and a disabled Save', () => {
    const html = renderToStaticMarkup(createElement(ImportForm, {}))
    expect(html).toContain('One person per line: name, then mobile number or email')
    expect(html).toContain('Paste from a spreadsheet or your contacts.')
    expect(html).toContain('Saving doesn’t send anything or create accounts.')
    expect(html).toContain('>Save invites<')
    expect(html).toContain('disabled')
    expect(html).not.toContain('ready')
  })
})
