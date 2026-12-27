import { describe, expect, it, vi } from 'vitest'
import { folderFromLsof, listenersFromLsof } from '../../scripts/port-owner'

const asked = vi.hoisted(() => [] as string[])

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawnSync: (program: string, args: string[]) => {
    asked.push(program)
    const says: Record<string, string> = {
      '-nP -iTCP:3000 -sTCP:LISTEN -Fp': 'p412\nf19\np977\nf19\n',
      '-a -p 412 -d cwd -Fn': 'p412\nfcwd\nn/Users/me/My apps/vamoverse\n',
    }
    return { stdout: says[args.join(' ')] ?? '' }
  },
}))

describe('what a Mac’s lsof says', () => {
  it('names everybody who listens on the port, or nobody', () => {
    expect(listenersFromLsof(3000)).toEqual([412, 977])
    expect(listenersFromLsof(3001)).toEqual([])
  })

  it('names the folder a process runs in, or none', () => {
    expect(folderFromLsof(412)).toBe('/Users/me/My apps/vamoverse')
    expect(folderFromLsof(977)).toBeNull()
  })

  it('comes only from lsof', () => {
    expect(new Set(asked.map((program) => program.split('/').at(-1)))).toEqual(new Set(['lsof']))
  })
})
