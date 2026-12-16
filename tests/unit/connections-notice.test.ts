import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const { ConnectionsList } = await import('@/app/(app)/settings/connections/connections-list')

const grant = (over: Record<string, unknown> = {}) => ({
  clientId: 'claude', clientName: 'Claude', scopes: ['read'], state: 'active',
  connectedAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null, ...over,
})
const clients = [{ key: 'chatgpt', name: 'ChatGPT', mcpUrl: 'https://x', clientId: 'chatgpt', connectUrl: null }]

describe('Connections disconnect notice (77-4)', () => {
  it('lists live connections with no notice by default', () => {
    const m = renderToStaticMarkup(createElement(ConnectionsList, { grants: [grant()] as never, clients: clients as never }))
    expect(m).toContain('Claude')
    expect(m).toContain('ChatGPT')
    expect(m).not.toContain('role="status"')
  })

  it('shows the one-line revoke notice when present', () => {
    const m = renderToStaticMarkup(createElement(ConnectionsList, {
      grants: [] as never, clients: clients as never,
      initialNotice: { title: 'We disconnected Claude', body: 'because your password changed. Reconnect any time.' } as never,
    }))
    expect(m).toContain('role="status"')
    expect(m).toContain('We disconnected Claude')
    expect(m).toContain('Reconnect any time.')
  })
})
