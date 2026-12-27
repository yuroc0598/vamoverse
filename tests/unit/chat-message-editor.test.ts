import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const { MessageEditor } = await import('@/components/chat/message-editor')
const noop = () => undefined

describe('in-place message edit (304)', () => {
  it('edits the text in place with Cancel and Save', () => {
    const m = renderToStaticMarkup(createElement(MessageEditor, { initial: 'See you at 4!', onSave: noop, onCancel: noop }))
    expect(m).toContain('See you at 4!')
    expect(m).toContain('>Save</button>')
    expect(m).toContain('>Cancel</button>')
  })
})
