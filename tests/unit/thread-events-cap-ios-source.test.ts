import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const read = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const inbox = read('InboxScreens.swift')

describe('Collapsed updates row caps labels at 3 with +N', () => {
  it('shows at most the first 3 labels, then the overflow count', () => {
    expect(inbox).toContain('Array(events.labels.prefix(3)).joined(separator: " · ")')
    expect(inbox).toContain(' +\\(events.labels.count - 3)"')
    expect(inbox).not.toContain('events.labels.joined(separator: " · ")')
  })
})
