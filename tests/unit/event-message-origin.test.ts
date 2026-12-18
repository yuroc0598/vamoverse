import { describe, expect, test } from 'vitest'
import { hideMessageGroup } from '@/lib/event-message-origin'

describe('hideMessageGroup', () => {
  test('hides when opened from a chat thread', () => {
    expect(hideMessageGroup('/messages/abc123')).toBe(true)
  })
  test('hides for thread sub-pages', () => {
    expect(hideMessageGroup('/messages/abc123/info')).toBe(true)
  })
  test('shows when opened from calendar or without origin', () => {
    expect(hideMessageGroup('/calendar')).toBe(false)
    expect(hideMessageGroup(undefined)).toBe(false)
    expect(hideMessageGroup(null)).toBe(false)
  })
  test('shows for non-chat origins that merely contain the word', () => {
    expect(hideMessageGroup('/students')).toBe(false)
  })
})
