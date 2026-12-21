import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const edit = readFileSync('ios-native/Vamoverse/MyPageEditScreen.swift', 'utf8')
const screen = readFileSync('ios-native/Vamoverse/MyPageScreen.swift', 'utf8')

describe('editor identity mirrors the page handle rule for player and parent (UX-1 #102)', () => {
  it('gates the username row on the player-or-parent role, not player-only', () => {
    const player = edit.slice(edit.indexOf('private struct PlayerMyPageEdit'))
    expect(player).toContain('let showHandle = roleName == MyPageRole.player.rawValue || roleName == MyPageRole.parent.rawValue')
    expect(player).toContain('if showHandle {')
    expect(player).toContain('identifier: "mypageEdit.username"')
  })

  it('uses the same role source and rule as My Page', () => {
    expect(edit).toContain('let roleName = MyPage.role(data.2)?.rawValue')
    expect(screen).toContain('let showHandle = roleName == MyPageRole.player.rawValue || roleName == MyPageRole.parent.rawValue')
  })
})
