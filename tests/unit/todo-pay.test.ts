import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const actions = readFileSync('src/components/todo/todo-actions.tsx', 'utf8')

describe('todo pay', () => {
  it('opens the pay sheet instead of the signup page', () => {
    expect(actions).toContain("if (action.key === 'pay' && action.path)")
    expect(actions).toContain('await openSheet(action.path)')
    expect(actions).toContain('<PaySheet bill={paying.bill}')
  })
})
