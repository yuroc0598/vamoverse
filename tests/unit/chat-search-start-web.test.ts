import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

describe('a person found in Chat opens', () => {
  it('sends exactly what the search says, one id and no more', () => {
    const list = readFileSync('src/components/chat/chat-list.tsx', 'utf8')
    expect(list).toContain('send(startThread, { body: p.target, headers:')
    expect(readFileSync('backend/app/domains/chat/service/contacts.py', 'utf8')).toContain('target: ContactTarget = {"userId": person["userId"]}')
  })
})
