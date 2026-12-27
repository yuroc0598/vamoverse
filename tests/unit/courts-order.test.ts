import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { dropIds } from '@/lib/courts-order'

describe('court drag and drop', () => {
  it('a drop on the upper half lands in front', () => {
    expect(dropIds(['a', 'b', 'c'], 'c', 'a', false)).toEqual(['c', 'a', 'b'])
  })

  it('a drop on the lower half lands below, with two courts', () => {
    expect(dropIds(['a', 'b'], 'a', 'b', true)).toEqual(['b', 'a'])
  })

  it('a drop on the lower half lands below, with three courts', () => {
    expect(dropIds(['a', 'b', 'c'], 'a', 'b', true)).toEqual(['b', 'a', 'c'])
    expect(dropIds(['a', 'b', 'c'], 'a', 'c', true)).toEqual(['b', 'c', 'a'])
  })

  it('a drop back up lands in front, with two courts and with three', () => {
    expect(dropIds(['b', 'a'], 'a', 'b', false)).toEqual(['a', 'b'])
    expect(dropIds(['b', 'a', 'c'], 'a', 'b', false)).toEqual(['a', 'b', 'c'])
    expect(dropIds(['b', 'c', 'a'], 'a', 'b', false)).toEqual(['a', 'b', 'c'])
  })

  it('dropping onto itself or nothing changes nothing', () => {
    expect(dropIds(['a', 'b'], 'a', 'a', true)).toBeNull()
    expect(dropIds(['a', 'b'], null, 'b', false)).toBeNull()
    expect(dropIds(['a', 'b'], 'a', 'x', false)).toBeNull()
  })
})

describe('court rows and backs', () => {
  it('the full court name wraps instead of cutting', () => {
    const source = readFileSync('src/app/(app)/settings/business/business-forms.tsx', 'utf8')
    expect(source).not.toContain('-webkit-line-clamp')
  })

  it('rename court has only its own way back', () => {
    const source = readFileSync('src/app/(app)/settings/settings-back.tsx', 'utf8')
    expect(source).toContain("path.startsWith('/settings/coaching/courts/')")
  })

  it('the grip drags with pointer events for finger and mouse, not HTML5 drag and drop', () => {
    const source = readFileSync('src/app/(app)/settings/business/business-forms.tsx', 'utf8')
    expect(source).toContain('onPointerDown')
    expect(source).toContain('setPointerCapture')
    expect(source).toContain('touch-none')
    expect(source).not.toContain('onDragStart')
    expect(source).not.toMatch(/<li key=\{court\.id\} draggable/)
  })
})
