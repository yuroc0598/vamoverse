import { describe, expect, test } from 'vitest'
import { personLabel, rowNameFields, statusNameFields } from '@/lib/payment-details'

describe('personLabel', () => {
  test('flagged name shows full plus handle', () => {
    expect(personLabel('Dave', 'Dave Kim', { username: 'davekim', showUsername: true })).toBe('Dave Kim · @davekim')
  })
  test('unflagged name stays exactly as today', () => {
    expect(personLabel('Dave', 'Dave Kim', { username: 'davekim', showUsername: false })).toBe('Dave')
  })
  test('missing fields stay exactly as today', () => {
    expect(personLabel('Dave', 'Dave Kim', null)).toBe('Dave')
    expect(personLabel('Dave', 'Dave Kim', {})).toBe('Dave')
    expect(personLabel('Dave Kim', 'Dave Kim', undefined)).toBe('Dave Kim')
  })
  test('flag without a handle stays exactly as today', () => {
    expect(personLabel('Dave', 'Dave Kim', { username: null, showUsername: true })).toBe('Dave')
  })
})

describe('statusNameFields', () => {
  test('status fields win when the status is there', () => {
    expect(statusNameFields({ username: 'a', showUsername: true }, { username: 'b', showUsername: false })).toEqual({ username: 'a', showUsername: true })
  })
  test('row fields cover a missing status', () => {
    expect(statusNameFields(null, { username: 'b', showUsername: true })).toEqual({ username: 'b', showUsername: true })
  })
})

describe('rowNameFields', () => {
  test('row fields apply only to the row person', () => {
    const row = { personFull: 'Dave Kim', username: 'davekim', showUsername: true }
    expect(rowNameFields(row, 'Dave Kim')).toBe(row)
    expect(rowNameFields(row, 'Alex Rivera')).toEqual({})
  })
})
