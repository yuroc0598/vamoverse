import { describe, expect, it } from 'vitest'
import type { MoveAnswer, MoveCard } from '@/lib/move-card'
import { moveAnswerByLine, moveCardView, moveDateHeadline, moveHeldByLine, moveMomentAt, movePayByLine, moveTermsLine, moveTermsShort } from '@/lib/move-card-view'
import { moveCard271, MOVE_TIME_ZONE } from './move-card-data'

const TZ = MOVE_TIME_ZONE
const dave = { isCoach: false, timeZone: TZ }
const alex = { isCoach: true, timeZone: TZ }

describe('move card bands (271)', () => {
  it('two children in one class get one Answer button', () => {
    const view = moveCardView(moveCard271(), dave)
    expect(view.band).toEqual({ tone: 'waiting', icon: 'clock', text: 'Alex asks to change the time' })
    expect(view.title).toBe('Noah and Leo’s group lesson')
    expect(view.buttons).toEqual([{ key: 'answerEach', label: 'Answer for each child', primary: true }])
    expect(view.showTerms).toBe(true)
  })
  it('a coach in a private chat sees only that family’s children', () => {
    const card = moveCard271()
    card.players[0] = { ...card.players[0]!, family: { userId: 'usr_dave', name: 'Dave Kim' } }
    card.players[1] = { ...card.players[1]!, family: { userId: 'usr_ken', name: 'Ken Tan' } }
    const view = moveCardView(card, alex, new Date(), { peerName: 'Dave Kim', peerUserId: 'usr_dave' })
    expect(view.title).toBe('Noah’s group lesson')
    expect(view.title).not.toContain('Leo')
  })
  it('a change of place names the place in the band', () => {
    const card = moveCard271()
    card.dates[0]!.changes = ['place']
    const view = moveCardView(card, dave)
    expect(view.band).toEqual({ tone: 'waiting', icon: 'pin', text: 'Alex asks to change the place' })
    expect(moveTermsLine(card, TZ)).toBeNull()
  })
  it('a place-only headline names the place, both join with a dot', () => {
    const card = moveCard271()
    card.dates[0]!.changes = ['place']
    card.dates[0]!.new.place = 'Central Park Courts'
    expect(moveDateHeadline(card.dates[0]!, 'new')).toBe('Central Park Courts')
    expect(moveDateHeadline(card.dates[0]!, 'old')).toBe('Fremont Tennis Center')
    card.dates[0]!.changes = ['time', 'place']
    expect(moveDateHeadline(card.dates[0]!, 'new')).toBe('Sat, Dec 5 · 3–4 PM · Central Park Courts')
  })
  it('explicit day places win over the nested moments', () => {
    const card = moveCard271()
    card.dates[0]!.changes = ['place']
    card.dates[0]!.oldPlace = 'Old Courts'
    card.dates[0]!.newPlace = 'New Courts'
    expect(moveDateHeadline(card.dates[0]!, 'new')).toBe('New Courts')
    expect(moveDateHeadline(card.dates[0]!, 'old')).toBe('Old Courts')
    card.dates[0]!.oldPlace = ''
    card.dates[0]!.newPlace = ''
    expect(moveDateHeadline(card.dates[0]!, 'new')).toBe(card.dates[0]!.new.place)
  })
  it('after a family asks, the coach reads You accepted and the family the coach', () => {
    const card = moveCard271()
    card.askedBy = 'player'
    card.askedByName = 'Dave Kim'
    card.state = 'applied'
    card.appliedBy = 'answers'
    card.players = [{ ...card.players[0]!, answer: 'yes', allowed: [] }]
    card.allowed = []
    expect(moveCardView(card, alex).answers[0]?.title).toBe('You accepted')
    expect(moveCardView(card, dave, new Date(), { peerName: 'Alex Rivera' }).answers[0]?.title).toBe('Alex accepted')
  })
  it('names the view button and the cancelled noun per kind: class, lesson, hitting', () => {
    const ended = (kind: MoveCard['kind'], dateKind: 'group' | 'lesson' | 'hitting') => {
      const card = moveCard271()
      card.kind = kind
      card.dates[0]!.kind = dateKind
      card.state = 'ended'
      card.endReason = 'cancelled'
      return moveCardView(card, dave)
    }
    expect(ended('class', 'group').buttons).toEqual([{ key: 'viewClass', label: 'View class', primary: true }])
    const lesson = ended('one_on_one', 'lesson')
    expect(lesson.buttons).toEqual([{ key: 'viewLesson', label: 'View lesson', primary: true }])
    expect(lesson.answers[0]?.title).toBe('This lesson was cancelled')
    const hitting = ended('one_on_one', 'hitting')
    expect(hitting.buttons).toEqual([{ key: 'viewLesson', label: 'View session', primary: true }])
    expect(hitting.answers[0]?.title).toBe('This session was cancelled')
    const declined = moveCard271()
    declined.kind = 'one_on_one'
    declined.dates[0]!.kind = 'hitting'
    declined.dates[0]!.state = 'cancelled'
    declined.state = 'ended'
    declined.endReason = 'declined'
    declined.endedBy = { name: 'Alex Rivera', isYou: false }
    const declinedView = moveCardView(declined, dave)
    expect(declinedView.band.text).toBe('The session is cancelled')
    expect(declinedView.answers[0]?.detail).toBe('The session is cancelled.')
  })
  it('the asker waits for the answers', () => {
    const view = moveCardView(moveCard271(), alex, new Date('2026-12-04T10:00:00-08:00'))
    expect(view.band.text).toBe('You asked to change the time')
    expect(view.buttons).toEqual([{ key: 'viewClass', label: 'View class', primary: true }])
    expect(view.answers[0]).toEqual({ tone: 'waiting', title: 'Waiting for Noah and Leo', detail: 'Answer by tomorrow, 2 PM.' })
    expect(view.showTerms).toBe(false)
  })
  it('one child left gets Accept and Decline', () => {
    const card = moveCard271()
    card.players = [card.players[1]!]
    const view = moveCardView(card, dave)
    expect(view.buttons).toEqual([
      { key: 'accept', label: 'Accept change', primary: true },
      { key: 'decline', label: 'Decline', primary: false },
    ])
  })
  it('one child left also shows the other child’s answer', () => {
    const card = moveCard271()
    card.players[0] = { ...card.players[0]!, answer: 'yes', allowed: [] }
    const view = moveCardView(card, dave)
    expect(view.buttons).toEqual([
      { key: 'accept', label: 'Accept change', primary: true },
      { key: 'decline', label: 'Decline', primary: false },
    ])
    expect(view.answers).toEqual([{ tone: 'yes', title: 'You accepted', detail: 'Waiting for others.' }])
  })
  it('several dates get a Review button and the other dates listed', () => {
    const card = moveCard271()
    const extra = (day: string) => ({ ...card.dates[0]!, new: { ...card.dates[0]!.new, startsAt: `2026-12-${day}T23:00:00.000Z`, endsAt: `2026-12-${day}T23:30:00.000Z` } })
    card.dates = [card.dates[0]!, extra('07'), extra('14')]
    const view = moveCardView(card, dave)
    expect(view.buttons).toEqual([{ key: 'reviewDates', label: 'Review 3 dates', primary: true }])
    expect(view.sameChangeLine).toBe('Same change on Dec 7 and Dec 14')
  })
  it('a private lesson names the child in small words', () => {
    const card = moveCard271()
    card.kind = 'one_on_one'
    card.dates = [{ ...card.dates[0]!, kind: 'lesson' }]
    card.players = [card.players[1]!]
    expect(moveCardView(card, dave).title).toBe('Leo’s private lesson')
    expect(moveCardView({ ...card, state: 'replaced' }, dave).title).toBe('Leo’s private lesson')
  })
})

describe('move card answers', () => {
  it('accepted for one and declined for the other names both', () => {
    const card = moveCard271()
    card.state = 'applied'
    card.appliedBy = 'answers'
    card.players = [
      { ...card.players[0]!, answer: 'no', allowed: [] },
      { ...card.players[1]!, answer: 'yes', allowed: [] },
    ]
    card.allowed = []
    const view = moveCardView(card, dave)
    expect(view.band).toMatchObject({ tone: 'changed', text: 'The time changed' })
    expect(view.title).toBe('Leo’s group lesson')
    expect(view.answers[0]).toEqual({ tone: 'yes', title: 'You accepted', detail: 'The class is now Sat, Dec 5 · 3–4 PM.' })
  })
  it('after Move now the family gets OK and Can’t make it', () => {
    const card = moveCard271()
    card.state = 'applied'
    card.appliedBy = 'move_now'
    card.players = [{ ...card.players[0]!, answer: 'told', allowed: ['ok', 'cant_make_it'] }]
    const view = moveCardView(card, dave)
    expect(view.band.text).toBe('Alex changed the time')
    expect(view.buttons.map((b) => b.label)).toEqual(['OK', 'Can’t make it'])
    expect(view.note).toBe('Noah keeps the spot. If the new time doesn’t work, cancelling is free until it starts.')
  })
  it('after Move now two keepers share the line', () => {
    const card = moveCard271()
    card.state = 'applied'
    card.appliedBy = 'move_now'
    card.players = card.players.map((p) => ({ ...p, answer: 'told' as const, allowed: ['ok', 'cant_make_it'] }))
    expect(moveCardView(card, dave).note).toBe('Noah and Leo keep the spots. If the new time doesn’t work, cancelling is free until it starts.')
  })
  it('a replaced request has no buttons and no names', () => {
    const view = moveCardView({ ...moveCard271(), state: 'replaced' }, dave)
    expect(view.band).toEqual({ tone: 'replaced', icon: 'clock', text: 'Replaced by a newer change' })
    expect(view.title).toBe('Noah and Leo’s group lesson')
    expect(view.dates).toEqual([])
    expect(view.answers).toEqual([{ tone: 'off', title: 'Replaced by a newer request', detail: null }])
    expect(view.buttons).toEqual([])
  })
  it('when the time stays the new time is crossed out instead', () => {
    const view = moveCardView({ ...moveCard271(), state: 'ended', endReason: 'expired' }, dave)
    expect(view.band.text).toBe('The time stays the same')
    expect(view.dates[0]!.stayed).toBe(true)
  })
  it('the coach who kept the time reads what they kept', () => {
    const card = moveCard271()
    const kept: MoveCard = { ...card, state: 'ended', endReason: 'kept', endedBy: { name: 'Alex Rivera', isYou: false } }
    expect(moveCardView(kept, dave).answers[0]!.title).toContain('Alex kept ')
    expect(moveCardView({ ...kept, endedBy: { name: 'Alex Rivera', isYou: true } }, alex).answers[0]!.title).toContain('You kept ')
  })
  it('with no answers at all the request ran out of time', () => {
    const view = moveCardView({ ...moveCard271(), state: 'ended', endReason: 'expired' }, dave)
    expect(view.answers).toEqual([{ tone: 'off', title: 'No answer in time', detail: expect.stringContaining('It stays at ') }])
  })
  it('a declined lesson that cancels names the cancel', () => {
    const card = moveCard271()
    const ended: MoveCard = {
      ...card, kind: 'one_on_one', ifDeclined: 'cancel', state: 'ended', endReason: 'declined',
      endedBy: { name: 'Dave Kim', isYou: true },
      dates: [{ ...card.dates[0]!, kind: 'lesson', state: 'cancelled' }],
    }
    const view = moveCardView(ended, dave)
    expect(view.band.text).toBe('The lesson is cancelled')
    expect(view.answers).toEqual([{ tone: 'no', title: 'You declined', detail: 'The lesson is cancelled.' }])
    expect(view.dates[0]!.oldText).toContain('3–4 PM')
    expect(view.dates[0]!.newText).toContain('2–3 PM')
    expect(view.dates[0]!.stayed).toBe(true)
    expect(view.dates[0]!.cancelled).toBe(true)
  })
  it('a declined card that stays keeps the stays band and the bold old time', () => {
    const card = moveCard271()
    const ended: MoveCard = {
      ...card, kind: 'one_on_one', ifDeclined: 'keep', state: 'ended', endReason: 'declined',
      endedBy: { name: 'Dave Kim', isYou: true },
      dates: [{ ...card.dates[0]!, kind: 'lesson', state: 'open' }],
    }
    const view = moveCardView(ended, dave)
    expect(view.band.text).toBe('The time stays the same')
    expect(view.dates[0]!.cancelled).toBe(false)
  })
})

describe('move card due label', () => {
  it('orange only within 24 hours', () => {
    const soon = moveAnswerByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-04T15:00:00-08:00'))
    expect(soon.urgent).toBe(true)
    expect(soon.text).toBe('Answer by tomorrow, 2 PM')
    const later = moveAnswerByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-01T10:00:00-08:00'))
    expect(later.urgent).toBe(false)
    expect(later.text).toBe('Answer by Sat, Dec 5 at 2 PM')
  })
  it('the To do label joins the day with a comma', () => {
    expect(moveAnswerByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-01T10:00:00-08:00'), 'todo').text).toBe('Answer by Sat, Dec 5, 2 PM')
  })
  it('bills pay by the day', () => {
    expect(movePayByLine('2026-12-14T22:00:00.000Z', TZ, new Date('2026-12-01T10:00:00-08:00'))).toEqual({ text: 'Pay by Mon, Dec 14', urgent: false })
    expect(movePayByLine('2026-12-14T22:00:00.000Z', TZ, new Date('2026-12-16T10:00:00-08:00'))).toEqual({ text: 'Was due Mon, Dec 14', urgent: false })
    expect(movePayByLine('2026-12-14T22:00:00.000Z', TZ, new Date('2026-12-14T10:00:00-08:00')).urgent).toBe(true)
  })
  it('holds name the time, spot holds only it', () => {
    expect(moveHeldByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-01T10:00:00-08:00'))).toEqual({ text: 'Held until Sat, Dec 5, 2 PM', urgent: false })
    expect(moveHeldByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-05T10:00:00-08:00'))).toEqual({ text: 'Held until today, 2 PM', urgent: true })
    expect(moveHeldByLine('2026-12-05T22:00:00.000Z', TZ, new Date('2026-12-05T10:00:00-08:00'), true)).toEqual({ text: 'Spot held until 2 PM', urgent: true })
  })
})

describe('move card moments', () => {
  it('full instants pass through', () => {
    expect(moveMomentAt('2026-12-05T23:00:00.000Z').toISOString()).toBe('2026-12-05T23:00:00.000Z')
  })
})

describe('move card terms and stayed times', () => {
  it('the terms name the free cancel time', () => {
    expect(moveTermsLine(moveCard271(), TZ, new Date('2026-12-04T10:00:00-08:00'))).toBe('If the class moves: free to cancel until today 3 PM.')
    expect(moveTermsLine({ ...moveCard271(), kind: 'one_on_one' }, TZ, new Date('2026-12-02T10:00:00-08:00'))).toBe('If you accept: free to cancel until Fri 3 PM.')
    expect(moveTermsLine({ ...moveCard271(), dates: [] }, TZ)).toBeNull()
  })
  it('the terms name the card charge before the family accepts, and never to a coach', () => {
    const said = { short: 'If the class moves: free to cancel until Fri 3 PM. $62.11 is charged to your card then.', long: 'long' }
    const at = (more: object, ifMoves: object = {}): MoveCard => {
      const card = moveCard271()
      return { ...card, askedBy: 'coach', dates: card.dates.map((d) => ({ ...d, bookings: d.bookings.map((b) => ({ ...b, ifAccepts: said, ifMoves: { ...b.ifMoves, chargeAt: '2026-12-04T23:00:00.000Z', chargedAtOnce: false, ...ifMoves } })) })), ...more } as MoveCard
    }
    const now = new Date('2026-12-02T10:00:00-08:00')
    expect(moveTermsLine(at({}), TZ, now)).toBe(said.short)
    expect(moveTermsShort(at({}), TZ, now)).toBe('Free to cancel until Fri 3 PM. $62.11 is charged to your card then.')
    expect(moveTermsLine(at({}, { chargeAt: null, chargedAtOnce: true }), TZ, now)).toBe(said.short)
    expect(moveTermsLine(at({}, { chargeAt: null }), TZ, now)).toBe('If the class moves: free to cancel until Fri 3 PM.')
    expect(moveTermsLine(at({ askedBy: 'player' }), TZ, now)).toBe('If the class moves: free to cancel until Fri 3 PM.')
    expect(moveTermsLine(at({ dates: [...at({}).dates, ...at({}).dates] }), TZ, now)).toBe('If the class moves: free to cancel until Fri 3 PM.')
  })
  it('the terms say too late once the time is over', () => {
    expect(moveTermsLine(moveCard271(), TZ, new Date('2026-12-05T10:00:00-08:00'))).toBe('If the class moves: too late to cancel for free.')
    expect(moveTermsLine({ ...moveCard271(), kind: 'one_on_one' }, TZ, new Date('2026-12-05T10:00:00-08:00'))).toBe('If you accept: too late to cancel for free.')
  })
  it('a stayed card crosses the new time and bolds the old one', () => {
    const view = moveCardView({ ...moveCard271(), state: 'ended', endReason: 'expired' }, dave)
    const day = view.dates[0]!
    expect(day.oldText).toContain('3–4 PM')
    expect(day.newText).toContain('2–3 PM')
  })
  it('declined only, class moved on, names who is off', () => {
    const card = moveCard271()
    card.state = 'applied'
    card.appliedBy = 'answers'
    card.dates = [{ ...card.dates[0]!, state: 'moved' }]
    card.players = [{ ...card.players[0]!, answer: 'no', allowed: [] }]
    card.allowed = []
    const view = moveCardView(card, dave)
    expect(view.band).toMatchObject({ tone: 'changed', text: 'The time changed' })
    expect(view.answers[0]).toEqual({ tone: 'no', title: 'You declined', detail: 'Noah is off this class.' })
  })
})

describe('move card coach states', () => {
  it('counts the class answers with the declined part', () => {
    const card = moveCard271()
    card.counts = { accepted: 9, declined: 1, pending: 1, total: 11 }
    const view = moveCardView(card, alex, new Date('2026-12-04T10:00:00-08:00'), { group: true })
    expect(view.title).toBe('Group lesson')
    expect(view.answers).toEqual([{ tone: 'waiting', title: '9 of 11 accepted', detail: '1 declined · 1 to answer' }])
  })
  it('names the family that answered in their private chat', () => {
    const card = moveCard271()
    card.players = card.players.map((p) => ({ ...p, answer: 'yes' as const, allowed: [] }))
    expect(moveCardView(card, alex, new Date(), { peerName: 'Dave Kim' }).answers).toEqual([
      { tone: 'yes', title: 'Dave accepted', detail: 'The class moves once everyone has answered.' },
    ])
    const no = moveCard271()
    no.players = [{ ...no.players[0]!, answer: 'no', allowed: [] }]
    expect(moveCardView(no, alex, new Date(), { peerName: 'Dave Kim' }).answers).toEqual([
      { tone: 'no', title: 'Dave declined', detail: 'If the class moves, Noah comes off.' },
    ])
  })
  it('waits for the peer by name in a private lesson', () => {
    const view = moveCardView({ ...moveCard271(), kind: 'one_on_one' }, alex, new Date('2026-12-04T15:00:00-08:00'), { peerName: 'Dave Kim' })
    expect(view.answers[0]).toEqual({ tone: 'waiting', title: 'Waiting for Dave', detail: 'Answer by tomorrow, 2 PM.' })
  })
  it('waits for the family by name in their private chat, counts only in the class chat', () => {
    const view = moveCardView(moveCard271(), alex, new Date('2026-12-04T15:00:00-08:00'), { peerName: 'Dave Kim' })
    expect(view.answers[0]).toEqual({ tone: 'waiting', title: 'Waiting for Dave', detail: 'Answer by tomorrow, 2 PM.' })
  })
  it('a moved class names the new time and who came off', () => {
    const card = moveCard271()
    card.state = 'applied'
    card.appliedBy = 'answers'
    card.players = [
      { ...card.players[0]!, answer: 'no', allowed: [] },
      { ...card.players[1]!, answer: 'yes', allowed: [] },
    ]
    const view = moveCardView(card, alex, new Date(), { group: true })
    expect(view.answers[0]!.title).toContain('Now ')
    expect(view.answers[0]).toEqual({ tone: 'yes', title: view.answers[0]!.title, detail: 'Noah came off.' })
  })
  it('a moved private lesson names who accepted', () => {
    const card = moveCard271()
    card.kind = 'one_on_one'
    card.state = 'applied'
    card.appliedBy = 'answers'
    const view = moveCardView(card, alex, new Date(), { peerName: 'Dave Kim' })
    expect(view.answers[0]!.title).toBe('Dave accepted')
    expect(view.answers[0]!.detail).toContain('Now ')
  })
  it.each(['pending', null])('a coach answers a player ask inline from the card-level permission (%s)', (coachAnswer) => {
    const card = moveCard271()
    card.askedBy = 'player'
    card.askedByName = 'Dave Kim'
    card.coachAnswer = coachAnswer as 'pending' | null
    card.allowed = ['answer']
    card.players = card.players.map((p) => ({ ...p, allowed: [] }))
    const view = moveCardView(card, alex)
    expect(view.band.text).toBe('Dave asks to change the time')
    expect(view.buttons).toEqual([
      { key: 'accept', label: 'Accept change', primary: true },
      { key: 'decline', label: 'Decline', primary: false },
    ])
  })
})

describe('a camp day is called a camp day', () => {
  const camp = (kind: 'camp' | 'tournament' | 'group' = 'camp'): MoveCard => {
    const card = moveCard271()
    card.dates[0] = { ...card.dates[0]!, kind }
    return card
  }
  const applied = (answer: MoveAnswer, allowed: ('ok' | 'cant_make_it')[], kind: 'camp' | 'tournament' | 'group' = 'camp'): MoveCard => {
    const card = camp(kind)
    card.state = 'applied'
    card.appliedBy = 'move_now'
    card.allowed = []
    card.players = card.players.map((p) => ({ ...p, answer, allowed }))
    return card
  }

  it('after the OK, and after a day that was cancelled in the meantime', () => {
    const view = moveCardView(applied('seen', []), dave)
    expect(view.answers).toEqual([{ tone: 'yes', title: 'Alex moved this camp day from Sat, Dec 5 · 2–3 PM', detail: null }])
    expect(view.buttons).toEqual([{ key: 'viewClass', label: 'View camp day', primary: true }])
    const gone = moveCardView(applied('told', []), dave)
    expect(gone.band.text).toBe('Alex changed the time')
    expect(gone.answers).toEqual([{ tone: 'yes', title: 'Alex moved this camp day from Sat, Dec 5 · 2–3 PM', detail: null }])
    expect(gone.buttons.map((b) => b.label)).toEqual(['View camp day'])
    expect(JSON.stringify(gone)).not.toMatch(/OK|keep|accepted/)
    expect(moveCardView(applied('told', ['ok', 'cant_make_it']), dave).buttons.map((b) => b.key)).toEqual(['ok', 'cantMakeIt'])
  })
  it('nobody accepts a class that was moved at once, whatever each child does with it', () => {
    const each = (...answers: MoveAnswer[]) => {
      const card = applied('told', [], 'group')
      card.players = answers.map((answer, i) => ({ ...card.players[i % card.players.length]!, playerId: `ply_${i}`, name: ['Noah Kim', 'Leo Kim'][i]!, answer }))
      return moveCardView(card, dave).answers
    }
    const moved = 'Alex moved this class from Sat, Dec 5 · 2–3 PM'
    expect(each('told', 'told')).toEqual([{ tone: 'yes', title: moved, detail: null }])
    expect(each('seen', 'told')).toEqual([{ tone: 'yes', title: moved, detail: null }])
    expect(each('cant', 'seen')).toEqual([{ tone: 'yes', title: moved, detail: null }])
    expect(each('cant', 'told')).toEqual([{ tone: 'yes', title: moved, detail: null }])
    expect(each('cant', 'cant')).toEqual([{ tone: 'off', title: 'You cancelled', detail: `${moved}.` }])
  })
  it('an answer given before the coach moved it at once stays what it was', () => {
    const each = (...answers: MoveAnswer[]) => {
      const card = applied('told', [], 'group')
      card.players = answers.map((answer, i) => ({ ...card.players[i % card.players.length]!, playerId: `ply_${i}`, name: ['Noah Kim', 'Leo Kim'][i]!, answer }))
      return moveCardView(card, dave).answers
    }
    const moved = 'Alex moved this class from Sat, Dec 5 · 2–3 PM.'
    expect(each('yes', 'yes')).toEqual([{ tone: 'yes', title: 'You accepted', detail: moved }])
    expect(each('yes', 'no')).toEqual([{ tone: 'yes', title: 'You accepted for Noah and declined for Leo', detail: moved }])
    expect(each('no', 'no')).toEqual([{ tone: 'no', title: 'You declined', detail: 'Noah and Leo are off this class.' }])
    expect(each('no')).toEqual([{ tone: 'no', title: 'You declined', detail: 'Noah is off this class.' }])
    expect(each('yes', 'told')).toEqual([{ tone: 'yes', title: moved.slice(0, -1), detail: null }])
  })
  it('a tournament and a class keep their own word', () => {
    expect(moveCardView(applied('seen', [], 'tournament'), dave).buttons[0]!.label).toBe('View tournament')
    expect(moveCardView(applied('seen', [], 'group'), dave).answers[0]!.title).toBe('Alex moved this class from Sat, Dec 5 · 2–3 PM')
  })
  it('in the request and its terms', () => {
    const now = new Date('2026-12-01T12:00:00Z')
    expect(moveTermsLine(camp(), TZ, now)).toMatch(/^If the camp day moves: free to cancel until /)
    const until = (days: number) => {
      const card = camp()
      card.dates = card.dates.map((d) => ({ ...d, bookings: d.bookings.map((b) => ({ ...b, ifMoves: { ...b.ifMoves, freeCancelUntil: '2026-12-14T17:00:00Z' } })) }))
      return moveTermsLine(card, TZ, new Date(Date.parse('2026-12-14T17:00:00Z') - days * 86_400_000))
    }
    expect(until(6)).toBe('If the camp day moves: free to cancel until Mon 9 AM.')
    expect(until(7)).toBe('If the camp day moves: free to cancel until Mon, Dec 14 at 9 AM.')
    expect(until(14)).toBe('If the camp day moves: free to cancel until Mon, Dec 14 at 9 AM.')
    expect(moveTermsShort(camp(), TZ, now)).toMatch(/^Free to cancel until /)
    expect(moveTermsLine(camp('group'), TZ, now)).toMatch(/^If the class moves: /)
    const card = camp()
    card.players = card.players.map((p, i) => ({ ...p, answer: i === 0 ? 'yes' as const : 'no' as const, allowed: [], family: { userId: 'usr_dave', name: 'Dave Kim' } }))
    const lines = moveCardView(card, alex, now, { peerName: 'Dave Kim' }).answers.map((a) => a.detail)
    expect(lines).toEqual(['The camp day moves once everyone has answered.', 'If the camp day moves, Leo comes off.'])
  })
})
