import { describe, expect, it } from 'vitest'
import { withPlayers } from '@/lib/navigation'
import { pickedOf, signUpLinkOf } from '@/lib/signup-link'

const camp = { ageMin: 6, ageMax: 14 }
const kid = (overrides = {}) => ({ id: 'leo', displayName: 'Leo Kim', age: 9, state: 'pick', options: [{ eligible: true }], ...overrides })
const mia = (overrides = {}) => kid({ id: 'mia', displayName: 'Mia Kim', age: 11, ...overrides })
const entry = (playerId: string | null, status = 'confirmed') => ({ playerId, status })
const another = { text: 'Sign up another child', href: '/e/e1?nopick=1' }

describe('sign up the next child from a receipt (236, 299)', () => {
  it('asks for another child and picks nobody, also when only one is left', () => {
    expect(signUpLinkOf([kid(), mia()], [entry('mia')], camp, 'e1')).toEqual(another)
    expect(signUpLinkOf([kid(), mia()], [], camp, 'e1')).toEqual(another)
  })

  it.each(['cancelled', 'late_cancelled'])('names and picks the one child who was signed up and dropped out: %s', (status) => {
    expect(signUpLinkOf([kid(), mia()], [entry('mia'), entry('leo', status)], camp, 'e1'))
      .toEqual({ text: 'Sign up Leo', href: '/e/e1?players=leo&nopick=1' })
  })

  it('does not name a child who was only invited: declined, ran out, taken back or still open', () => {
    for (const status of ['declined', 'expired', 'withdrawn', 'invited']) {
      expect(signUpLinkOf([kid(), mia()], [entry('mia'), entry('leo', status), entry(null, 'cancelled')], camp, 'e1'), status).toEqual(another)
    }
  })

  it('names nobody while a second child is left as well', () => {
    expect(signUpLinkOf([kid(), mia()], [entry('leo', 'cancelled')], camp, 'e1')).toEqual(another)
  })

  it.each(['held', 'confirmed', 'waitlisted', 'offered'])('hides when nobody is left to sign up: %s', (status) => {
    expect(signUpLinkOf([kid()], [entry('leo', 'cancelled'), entry('leo', status)], camp, 'e1')).toBeNull()
    expect(signUpLinkOf([], [], camp, 'e1')).toBeNull()
  })

  it('skips a child too young for the camp', () => {
    expect(signUpLinkOf([kid({ age: 4 })], [], camp, 'e1')).toBeNull()
    expect(signUpLinkOf([kid({ age: 4 }), mia()], [entry('mia', 'cancelled')], camp, 'e1'))
      .toEqual({ text: 'Sign up Mia', href: '/e/e1?players=mia&nopick=1' })
  })

  it('skips a signed-up or ineligible child', () => {
    expect(signUpLinkOf([kid({ state: 'signed_up' })], [], camp, 'e1')).toBeNull()
    expect(signUpLinkOf([kid({ options: [{ eligible: false }] })], [], camp, 'e1')).toBeNull()
  })
})

describe('who is ticked when the sign-up opens (236, 237, 299)', () => {
  const entries = [entry('noah'), entry('leo', 'invited'), entry('mia', 'cancelled'), entry(null, 'invited')]
  const from = (href: string) => pickedOf(Object.fromEntries(new URL(href, 'https://vamoverse.app').searchParams), entries)

  it('nobody from a receipt, not even an invited child', () => {
    expect(from('/e/e1?nopick=1')).toEqual([])
  })
  it('only the named child who comes back', () => {
    expect(from('/e/e1?players=mia&nopick=1')).toEqual(['mia'])
  })
  it('the invited child on the camp page and from the invitation', () => {
    expect(from('/e/e1')).toEqual(['leo'])
    expect(from('/e/e1?option=o1')).toEqual(['leo'])
    expect(from('/e/e1?players=leo')).toEqual(['leo'])
  })
  it('the child just added, beside whoever was ticked by the page before', () => {
    expect(from(withPlayers('/e/e1?nopick=1', ['zoe']))).toEqual(['zoe'])
    expect(from(withPlayers('/e/e1', ['zoe']))).toEqual(['zoe', 'leo'])
  })
})
