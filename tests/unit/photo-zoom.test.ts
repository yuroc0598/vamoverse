import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PhotoZoom } from '@/components/photo-zoom'

describe('photo zoom', () => {
  it('renders a photo button and no open dialog', () => {
    const html = renderToStaticMarkup(createElement(PhotoZoom, { name: 'Sam Okafor', photoUrl: null, log: 'person.photo' }))
    expect(html).toContain('data-log="person.photo"')
    expect(html).toContain('aria-label="Open photo"')
    expect(html).not.toContain('role="dialog"')
  })
})
