import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { filterWhoPlayers, InviteWhoSheet, inviteWhoTitle, type InviteWhoPlayer } from '@/components/people/invite-who-sheet'

const players: InviteWhoPlayer[] = [
  { playerId: 'ply_noah', name: 'Noah Kim', photoUrl: null, phone: '+14155550110' },
  { playerId: 'ply_leo', name: 'Leo Kim', photoUrl: null },
]

const render = (patch: Partial<Parameters<typeof InviteWhoSheet>[0]> = {}) => {
  const props = { players, ...patch } as Parameters<typeof InviteWhoSheet>[0]
  props.children = () => null
  return renderToStaticMarkup(createElement(InviteWhoSheet, props))
}

describe('the shared who question for inviting (289)', () => {
  it('renders one Invite to a session button and nothing else while closed', () => {
    const html = render()
    expect(html).toContain('>Invite to a session<')
    expect(html).not.toContain('Who is it for?')
    expect(html).not.toContain('role="checkbox"')
  })

  it('opens the who sheet with the search, one photo row and one box per child, and no session slot until one is picked', () => {
    const html = render({ initialOpen: true })
    expect(html).toContain('Invite to a session · Who is it for?')
    expect(html).toContain('placeholder="Search name or phone"')
    expect(html).toContain('>Noah Kim<')
    expect(html).toContain('>Leo Kim<')
    expect(html.match(/role="checkbox"/g)).toHaveLength(2)
    expect(html.match(/aria-checked="false"/g)).toHaveLength(2)
    expect(html).toContain('border-[#6F9986]')
    expect(html).not.toContain('bg-[#4F7463]')
    expect(render({ initialOpen: true, children: () => 'SESSIONS' })).not.toContain('SESSIONS')
  })

  it('titles the sheet by who is picked, with first names', () => {
    expect(inviteWhoTitle(players, [])).toBe('Invite to a session · Who is it for?')
    expect(inviteWhoTitle(players, ['ply_noah'])).toBe('Invite Noah to a session')
    expect(inviteWhoTitle(players, ['ply_noah', 'ply_leo'])).toBe('Invite Noah and Leo to a session')
    expect(inviteWhoTitle(players, ['ply_noah', 'ply_gone'])).toBe('Invite Noah to a session')
  })

  it('finds children by name or phone', () => {
    expect(filterWhoPlayers(players, '')).toHaveLength(2)
    expect(filterWhoPlayers(players, 'leo')).toEqual([players[1]])
    expect(filterWhoPlayers(players, '55550110')).toEqual([players[0]])
    expect(filterWhoPlayers(players, 'zzz')).toHaveLength(0)
  })
})
