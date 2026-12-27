import { describe, expect, it } from 'vitest'
import { levelGateLine, levelGateRange, parseLevelRef } from '@/lib/level-gate'

describe('parseLevelRef', () => {
  it('reads a session, series or booking out of the return path', () => {
    expect(parseLevelRef('/s/ses_1')).toEqual({ kind: 'session', id: 'ses_1' })
    expect(parseLevelRef('/series/off_1')).toEqual({ kind: 'series', id: 'off_1' })
    expect(parseLevelRef('/b/bkg_1')).toEqual({ kind: 'booking', id: 'bkg_1' })
    expect(parseLevelRef('/b/bkg_1?t=tok_9&paid=1')).toEqual({ kind: 'booking', id: 'bkg_1', token: 'tok_9' })
  })
  it('ignores anything that is not a class or booking page', () => {
    for (const next of ['/calendar', '/messages', '/settings', '/sessions/ses_1', '/s/', 'https://evil.example/s/ses_1']) expect(parseLevelRef(next), next).toBeNull()
  })
})

describe('levelGateRange', () => {
  it('names the system and both ends', () => {
    expect(levelGateRange('ntrp', 3, 4)).toBe('NTRP 3.0–4.0')
    expect(levelGateRange('utr', 6, 8)).toBe('UTR 6–8')
    expect(levelGateRange('ntrp', 3.5, null)).toBe('NTRP 3.5+')
    expect(levelGateRange('wtn', null, 20)).toBe('WTN up to 20')
  })
  it('stays quiet without a range', () => {
    expect(levelGateRange(null, 3, 4)).toBeNull()
    expect(levelGateRange('ntrp', null, null)).toBeNull()
  })
})

describe('levelGateLine', () => {
  it('names the class and its range before asking', () => {
    expect(levelGateLine('3.5 Doubles Clinic', 'ntrp', 3, 4, null)).toBe('3.5 Doubles Clinic is for NTRP 3.0–4.0. What’s your level?')
  })
  it('falls back to tiers, then to nothing', () => {
    expect(levelGateLine('Kids Camp', null, null, null, ['red_ball', 'orange_ball'])).toBe('Kids Camp is for Red ball, Orange ball. What’s your level?')
    expect(levelGateLine('Open Hit', null, null, null, null)).toBeNull()
    expect(levelGateLine(null, 'ntrp', 3, 4, null)).toBeNull()
  })
})
