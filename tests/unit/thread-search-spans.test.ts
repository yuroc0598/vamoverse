import { describe, expect, it } from 'vitest'
import { snippetAround, snippetWindow, spansInSnippet } from '@/server/modules/messaging/thread-search'

const TOKEN = '@member'
const at = (body: string, nth = 0) => {
  let i = -1
  for (let n = 0; n <= nth; n++) i = body.indexOf(TOKEN, i + 1)
  return i
}
const span = (start: number, label = 'Maya Chen') => ({ start, end: start + TOKEN.length, label })

describe('snippetWindow keeps the snippet text and reports where it came from', () => {
  it('returns the whole body untouched with no offset when it fits', () => {
    const body = 'Hi @member see you'
    expect(snippetWindow(body, 'see')).toEqual({ text: body, offset: 0, start: 0, end: body.length })
    expect(snippetAround(body, 'see')).toBe(body)
  })

  it('a clipped snippet reports its window and the leading ellipsis shift', () => {
    const body = `${'a'.repeat(400)} needle ${'b'.repeat(400)}`
    const w = snippetWindow(body, 'needle')
    expect(w.text.startsWith('…')).toBe(true)
    expect(w.text.endsWith('…')).toBe(true)
    expect(w.text.slice(1, -1)).toBe(body.slice(w.start, w.end))
    expect(w.offset).toBe(1 - w.start)
    expect(w.text.length).toBeLessThanOrEqual(240)
    expect(snippetAround(body, 'needle')).toBe(w.text)
  })

  it('a snippet clipped only at the end has no leading shift', () => {
    const body = `needle ${'b'.repeat(400)}`
    const w = snippetWindow(body, 'needle')
    expect(w).toMatchObject({ start: 0, offset: 0 })
    expect(w.text.endsWith('…')).toBe(true)
    expect(w.text.startsWith('…')).toBe(false)
  })
})

describe('spansInSnippet translates only the mentions the snippet fully contains', () => {
  it('shifts offsets to snippet positions so the token lines up exactly', () => {
    const body = `${'x'.repeat(300)} @member ok needle ${'y'.repeat(300)}`
    const w = snippetWindow(body, 'needle')
    const out = spansInSnippet([span(at(body))], w)
    expect(out).toHaveLength(1)
    expect(w.text.slice(out[0].start, out[0].end)).toBe(TOKEN)
    expect(out[0].label).toBe('Maya Chen')
  })

  it('drops a mention that is cut by the start or the end of the window, and keeps the whole ones', () => {
    const body = `@member ${'x'.repeat(300)} needle ${'y'.repeat(300)} @member`
    const w = snippetWindow(body, 'needle')
    expect(spansInSnippet([span(at(body, 0)), span(at(body, 1))], w)).toEqual([])
    const edge = { start: w.start, end: w.start + TOKEN.length, label: 'A' }
    const kept = spansInSnippet([edge], w)
    expect(kept).toHaveLength(1)
    expect(kept[0].start).toBe(edge.start + w.offset)
    expect(spansInSnippet([{ start: w.start - 1, end: w.start - 1 + TOKEN.length, label: 'A' }], w)).toEqual([])
    expect(spansInSnippet([{ start: w.end - TOKEN.length, end: w.end, label: 'A' }], w)).toHaveLength(1)
    expect(spansInSnippet([{ start: w.end - TOKEN.length + 1, end: w.end + 1, label: 'A' }], w)).toEqual([])
  })

  it('does not move offsets when nothing was clipped and returns nothing without spans', () => {
    const body = 'Hi @member'
    const w = snippetWindow(body, 'hi')
    expect(spansInSnippet([span(3)], w)).toEqual([{ start: 3, end: 10, label: 'Maya Chen' }])
    expect(spansInSnippet(undefined, w)).toEqual([])
    expect(spansInSnippet([], w)).toEqual([])
  })

  it('counts UTF-16 units: an emoji before the token shifts it by two and the shifted token still lines up', () => {
    const body = `${'🎾'.repeat(150)} @member ${'z'.repeat(40)} needle ${'🎾'.repeat(150)}`
    const w = snippetWindow(body, 'needle')
    const out = spansInSnippet([span(at(body))], w)
    expect(out).toHaveLength(1)
    expect(w.text.slice(out[0].start, out[0].end)).toBe(TOKEN)
  })

  it('never invents a label: the label is carried over unchanged', () => {
    const body = 'a @member b'
    expect(spansInSnippet([{ start: 2, end: 9, label: 'Me' }], snippetWindow(body, 'a'))[0].label).toBe('Me')
  })
})
