import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { ThreadThumb } = await import('@/components/chat/thread-thumb')

const thread = (tiles: { photoUrl: string | null }[]) => ({ title: 'Clinic', kind: 'offering', photoUrl: null, photoTiles: tiles }) as never

describe('group mosaic layout (296)', () => {
  it('centers one head on top with two below for three people', () => {
    const m = renderToStaticMarkup(createElement(ThreadThumb, { thread: thread([{ photoUrl: null }, { photoUrl: null }, { photoUrl: null }]) }))
    expect(m).toContain('grid-cols-4 grid-rows-2')
    expect(m).toContain('col-span-2 col-start-2')
  })

  it('splits two people into full-height halves', () => {
    const m = renderToStaticMarkup(createElement(ThreadThumb, { thread: thread([{ photoUrl: null }, { photoUrl: null }]) }))
    expect(m).toContain('grid-cols-2 grid-rows-1')
  })

  it('shows a head on mint where nobody has a photo', () => {
    const m = renderToStaticMarkup(createElement(ThreadThumb, { thread: thread([{ photoUrl: null }]) }))
    expect(m).toContain('bg-[#C9DFD3]')
    expect(m).toContain('lucide-user')
  })
})
