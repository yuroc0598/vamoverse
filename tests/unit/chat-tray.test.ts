import { readFileSync } from 'fs'
import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }) }))

const { ChatTray, ContactCard, LocationCard, TrayPlusButton } = await import('@/components/chat/composer-tray')

const people = [
  { playerId: 'p1', name: 'Dave Kim' },
  { playerId: 'p2', name: 'Leo Kim' },
]
const targets = [{ key: 'offering:o1', title: 'Tuesday Clinic', detail: 'Tue 5 PM', target: { offeringId: 'o1' } }]
const base = { threadId: 'cnv_1', chatBoundary: null, people, targets, onSent: () => undefined, openSignal: 0 }

describe('chat + tray (79-7)', () => {
  it('plus button opens the tray', () => {
    const m = renderToStaticMarkup(createElement(TrayPlusButton, { onClick: () => undefined }))
    expect(m).toContain('aria-label="More"')
    expect(m).toContain('data-log="chat.tray.open"')
  })

  it('tiles show Invite to a session, Location and Contact; Invite hides without canInvite', () => {
    const m = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: true, openSignal: 1 }))
    expect(m).toContain('>Invite to a session</span>')
    expect(m).toContain('>Location</span>')
    expect(m).toContain('>Contact</span>')
    const plain = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: false, openSignal: 1 }))
    expect(plain).not.toContain('>Invite to a session</span>')
    expect(plain).toContain('>Location</span>')
  })

  it('invite panel lists parent-first people with Parent on the first row and a disabled Continue', () => {
    const m = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: true, openSignal: 1, initialPanel: 'invite' }))
    expect(m).toContain('Dave Kim')
    expect(m).toContain('Leo Kim')
    expect(m).toContain('>Parent</span>')
    expect(m).toContain('>Continue</button>')
    expect(m).toContain('disabled')
  })

  it('offers a one-time pin before venues load and waits for a selection before sending', () => {
    const m = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: true, openSignal: 1, initialPanel: 'location' }))
    expect(m).toContain('Your current location')
    expect(m).toContain('aria-pressed="false"')
    expect(m).toMatch(/<button(?=[^>]*disabled)(?=[^>]*chat\.tray\.location\.send)[^>]*>/)
  })

  it('the send button names who gets a place or a contact', () => {
    const named = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: true, openSignal: 1, initialPanel: 'location', peerFirst: 'Alex' }))
    expect(named).toContain('Send to Alex')
    const plain = renderToStaticMarkup(createElement(ChatTray, { ...base, canInvite: true, openSignal: 1, initialPanel: 'location' }))
    expect(plain).toContain('>Send</button>')
    expect(plain).not.toContain('Send to')
  })

  it('location card shows label, address and a Maps link with the coordinates', () => {
    const m = renderToStaticMarkup(createElement(LocationCard, { lat: 37.5, lng: -121.9, label: 'Fremont Tennis Center', address: '1110 Stevenson Blvd' }))
    expect(m).toContain('Fremont Tennis Center')
    expect(m).toContain('1110 Stevenson Blvd')
    expect(m).toContain('query=37.5,-121.9')
    expect(m).toContain('Open in Maps')
  })

  it('contact card shows name and role line, with View page only when a href exists', () => {
    const m = renderToStaticMarkup(createElement(ContactCard, { name: 'Alex Rivera', roleLine: 'Coach · Fremont', viewHref: null }))
    expect(m).toContain('Alex Rivera')
    expect(m).toContain('Coach · Fremont')
    expect(m).not.toContain('View page')
    const linked = renderToStaticMarkup(createElement(ContactCard, { name: 'Alex Rivera', roleLine: null, viewHref: '/p/alex' }))
    expect(linked).toContain('View page')
    expect(linked).toContain('/p/alex')
  })

  it('wires the exact send shapes (location/contact beside body, invites per picked players)', () => {
    const source = readFileSync('src/components/chat/composer-tray.tsx', 'utf8')
    expect(source).toContain('location: { lat: court.latitude, lng: court.longitude, label:')
    expect(source).toContain('body: { body, contact: target }')
    expect(source).toContain('send(sendInvitesOp, { body: { playerIds, ...t.target } })')
    expect(source).toContain('disabled={pickedPeople.size === 0}')
    expect(source).toContain('c.latitude != null && c.longitude != null')
    expect(source).toContain('c.target.playerId || c.target.providerId) && !c.junior')
  })
})
