import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import {
  moveAnswerPath,
  moveAnswersBody,
  moveCantMakeItBody,
  moveCantMakeItPath,
  moveCoachAnswerBody,
  moveConflictCard,
  moveConflictNotice,
  moveDeclinePath,
  moveDetailPath,
  moveFirstName,
  moveInlineDecline,
  moveCoachAnswer,
  moveOkBody,
  moveOf,
  movePendingPlayers,
  movePlayerNames,
  moveRefundCents,
  moveSingleAnswer,
  moveToldPlayers,
  isMoveCard,
  performMoveButton,
  type MoveCard,
  type MoveDeps,
} from '@/lib/move-card'
import { moveCard271 } from './move-card-data'

const solo = (): MoveCard => {
  const card = moveCard271()
  return { ...card, kind: 'one_on_one', ifDeclined: 'keep', players: [card.players[1]!], counts: { accepted: 0, declined: 0, pending: 1, total: 1 } }
}

describe('move answers (271)', () => {
  const card = moveCard271()
  it('two pending players need the per-child page, never an inline answer', () => {
    expect(movePendingPlayers(card).map((p) => p.playerId)).toEqual(['ply_noah', 'ply_leo'])
    expect(moveSingleAnswer(card)).toBeNull()
  })
  it('Noah no and Leo yes send one body with the version text', () => {
    expect(moveAnswersBody(card, [{ playerId: 'ply_noah', choice: 'no' }, { playerId: 'ply_leo', choice: 'yes' }])).toEqual({
      version: 'v_a1',
      answers: [{ playerId: 'ply_noah', choice: 'no' }, { playerId: 'ply_leo', choice: 'yes' }],
    })
  })
  it("Noah's refund is his share only", () => {
    expect(moveRefundCents(card, ['ply_noah'])).toBe(5680)
    expect(moveRefundCents(card, ['ply_noah', 'ply_leo'])).toBe(11360)
    expect(moveRefundCents(card, ['ply_unknown'])).toBe(0)
  })
  it('reads first names for receipts', () => {
    expect(moveFirstName('Noah Kim')).toBe('Noah')
    expect(movePlayerNames(card, ['ply_noah', 'ply_x'])).toEqual(['Noah', 'You'])
  })
})

describe('move single answer (27)', () => {
  it('one pending player answers inline on the card', () => {
    expect(moveSingleAnswer(solo())?.playerId).toBe('ply_leo')
  })
  it('no inline answer once the viewer answered or may not answer', () => {
    const card = solo()
    expect(moveSingleAnswer({ ...card, allowed: [] })).toBeNull()
    expect(moveSingleAnswer({ ...card, players: [{ ...card.players[0]!, answer: 'yes' }] })).toBeNull()
  })
})

describe("move ok and can't make it (268)", () => {
  const card = moveCard271()
  it('ok keeps the version and the players', () => {
    expect(moveOkBody(card, ['ply_noah'])).toEqual({ version: 'v_a1', playerIds: ['ply_noah'] })
  })
  it("can't make it carries only the version, players and the family's own words", () => {
    expect(moveCantMakeItBody(card, ['ply_noah'])).toEqual({ version: 'v_a1', playerIds: ['ply_noah'] })
    expect(moveCantMakeItBody(card, ['ply_noah'], { reasonKey: 'sick', note: 'Flu' })).toEqual({
      version: 'v_a1', playerIds: ['ply_noah'], reasonKey: 'sick', note: 'Flu',
    })
  })
  it('told players wait for OK', () => {
    const told: MoveCard = { ...card, players: [{ ...card.players[0]!, answer: 'told', allowed: ['ok', 'cant_make_it'] }] }
    expect(moveToldPlayers(told).map((p) => p.playerId)).toEqual(['ply_noah'])
  })
})

describe('move card buttons', () => {
  const card = moveCard271()
  const posted: { path: string; body: unknown }[] = []
  const pushed: string[] = []
  const conflicts: { reason: string; card: MoveCard }[] = []
  const deps: MoveDeps = {
    post: async (path, body) => {
      posted.push({ path, body })
      return { card: { ...card, version: 'v_a2' }, movedDates: ['ses_1'] }
    },
    push: (path) => { pushed.push(path) },
    conflict: (reason, current) => { conflicts.push({ reason, card: current }) },
  }
  const paths = { detail: '/b/bkg_1', sheet: '/moves/chg_1/answers', decline: '/moves/chg_1/answers?choice=no&player=ply_noah', cantMakeIt: '/moves/chg_1/cant-make-it?player=ply_noah' }
  const family = { isCoach: false }

  it('accept posts yes for its players', async () => {
    const result = await performMoveButton(card, 'accept', ['ply_leo'], paths, family, deps)
    expect(result).toEqual({ status: 'posted', card: expect.objectContaining({ version: 'v_a2' }), moved: true })
    expect(posted.at(-1)).toEqual({
      path: '/v1/move-requests/chg_1/answers',
      body: { version: 'v_a1', answers: [{ playerId: 'ply_leo', choice: 'yes' }] },
    })
  })
  it('decline on a class opens the decline question, never posts', async () => {
    expect(moveInlineDecline(card)).toBe(false)
    const result = await performMoveButton(card, 'decline', ['ply_noah'], paths, family, deps)
    expect(result).toEqual({ status: 'navigated' })
    expect(pushed.at(-1)).toBe('/moves/chg_1/answers?choice=no&player=ply_noah')
  })
  it('decline on a kept one-on-one posts no inline', async () => {
    expect(moveInlineDecline(solo())).toBe(true)
    const result = await performMoveButton(solo(), 'decline', ['ply_leo'], { detail: null, sheet: null, decline: null, cantMakeIt: null }, family, deps)
    expect(result.status).toBe('posted')
    expect(posted.at(-1)).toEqual({
      path: '/v1/move-requests/chg_1/answers',
      body: { version: 'v_a1', answers: [{ playerId: 'ply_leo', choice: 'no' }] },
    })
  })
  it('a coach answers a player ask on the coach endpoint', async () => {
    const ask: MoveCard = { ...solo(), askedBy: 'player', askedByName: 'Dave Kim', coachAnswer: 'pending' }
    expect(moveCoachAnswer(ask, { isCoach: true })).toBe(true)
    expect(moveCoachAnswer(ask, family)).toBe(false)
    const result = await performMoveButton(ask, 'accept', [], paths, { isCoach: true }, deps)
    expect(result.status).toBe('posted')
    expect(posted.at(-1)).toEqual({ path: '/v1/coach/move-requests/chg_1/answer', body: { version: 'v_a1', choice: 'yes' } })
    expect(moveCoachAnswerBody(ask, 'no')).toEqual({ version: 'v_a1', choice: 'no' })
  })
  it('ok posts the version with its players', async () => {
    const result = await performMoveButton(card, 'ok', ['ply_noah'], paths, family, deps)
    expect(result.status).toBe('posted')
    expect(posted.at(-1)).toEqual({ path: '/v1/move-requests/chg_1/ok', body: { version: 'v_a1', playerIds: ['ply_noah'] } })
  })
  it('sheet buttons navigate when the page exists and stay out when it does not', async () => {
    expect(await performMoveButton(card, 'answerEach', [], paths, family, deps)).toEqual({ status: 'navigated' })
    expect(pushed.at(-1)).toBe('/moves/chg_1/answers')
    const missing = { detail: null, sheet: null, decline: null, cantMakeIt: null }
    expect(await performMoveButton(card, 'answerEach', [], missing, family, deps)).toEqual({ status: 'omitted' })
    expect(await performMoveButton(card, 'viewClass', [], missing, family, deps)).toEqual({ status: 'omitted' })
    expect(await performMoveButton(card, 'viewClass', [], paths, family, deps)).toEqual({ status: 'navigated' })
  })
  it('a 409 replaces the card instead of posting', async () => {
    const current: MoveCard = { ...card, version: 'v_a5' }
    const failing: MoveDeps = {
      ...deps,
      post: async () => { throw new ApiError('Changed', 409, 'conflict', { reason: 'players_changed', card: current }) },
    }
    const result = await performMoveButton(card, 'accept', ['ply_leo'], paths, family, failing)
    expect(result).toEqual({ status: 'conflict' })
    expect(conflicts.at(-1)).toEqual({ reason: 'players_changed', card: current })
  })
  it('other failures reach the caller', async () => {
    const failing: MoveDeps = { ...deps, post: async () => { throw new ApiError('Down', 0, 'unavailable', {}) } }
    await expect(performMoveButton(card, 'accept', ['ply_leo'], paths, family, failing)).rejects.toThrow('Down')
  })
})

describe('move card paths', () => {
  const card = moveCard271()
  it('names the answer, decline and cancel pages', () => {
    expect(moveAnswerPath(card)).toBe('/moves/chg_1/answers')
    expect(moveDeclinePath(card, 'ply_noah')).toBe('/moves/chg_1/answers?choice=no&player=ply_noah')
    expect(moveCantMakeItPath(card, ['ply_noah'])).toBe('/moves/chg_1/cant-make-it?player=ply_noah')
    expect(moveCantMakeItPath(card, ['ply_noah', 'ply_leo'])).toBe('/moves/chg_1/cant-make-it')
  })
  it('views open the booking for a family and the session for a coach', () => {
    expect(moveDetailPath(card, { isCoach: false })).toBe('/b/bkg_noah')
    expect(moveDetailPath(card, { isCoach: true })).toBe('/sessions/ses_1')
    expect(moveDetailPath({ ...card, dates: [{ ...card.dates[0]!, sessionId: null, dayId: 'evd_1' }] }, { isCoach: true })).toBe('/sessions/evd_1')
  })
})

describe('move card conflicts', () => {
  const current = { ...moveCard271(), version: 'v_a5' }
  it('a 409 with a reason and a current card replaces the shown card', () => {
    const error = new ApiError('Changed', 409, 'conflict', { reason: 'players_changed', card: current })
    expect(moveConflictCard(error)).toEqual({ reason: 'players_changed', card: current })
  })
  it('anything else is not a card conflict', () => {
    expect(moveConflictCard(new ApiError('Changed', 409, 'conflict', { reason: 'nope', card: current }))).toBeNull()
    expect(moveConflictCard(new ApiError('Changed', 409, 'conflict', { reason: 'players_changed' }))).toBeNull()
    expect(moveConflictCard(new ApiError('Bad', 400, 'invalid_input', {}))).toBeNull()
    expect(moveConflictCard(new Error('nope'))).toBeNull()
    expect(isMoveCard({ changeId: 'x' })).toBe(false)
    expect(isMoveCard(current)).toBe(true)
  })
  it('reads the card under either embed key', () => {
    expect(moveOf({ moveRequest: current })).toBe(current)
    expect(moveOf({ change: current })).toBe(current)
    expect(moveOf({})).toBeNull()
    expect(moveOf(null)).toBeNull()
  })
})

describe('move card stale texts', () => {
  it('names the reason the card changed', () => {
    expect(moveConflictNotice('players_changed', 1, 1)).toBe('The request changed. Check it again.')
    expect(moveConflictNotice('time_changed', 4, 3)).toBe('The request changed. Review the 3 dates that are left.')
    expect(moveConflictNotice('request_replaced', 1, 1)).toBe('This request was already answered or replaced.')
    expect(moveConflictNotice('already_answered', 1, 1)).toBe('This request was already answered or replaced.')
    expect(moveConflictNotice('booking_cancelled', 1, 1)).toBe('This booking was cancelled. Nothing changed.')
  })
})

describe('error envelope siblings (409)', () => {
  it('reason and card ride along even when details is missing', async () => {
    const { problemDetails } = await import('@/lib/api')
    const card = { changeId: 'chg_1', version: 'v_a2', dates: [], players: [] }
    expect(problemDetails({ error: { code: 'conflict', message: 'Changed', reason: 'players_changed', card } })).toEqual({ reason: 'players_changed', card })
    expect(problemDetails({ error: { code: 'x', message: 'm', details: { reason: 'old_way' } } })).toEqual({ reason: 'old_way' })
    expect(problemDetails({ error: { code: 'x', message: 'm' } })).toEqual({})
    expect(problemDetails(null)).toEqual({})
  })
})
