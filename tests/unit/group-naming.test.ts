import { readdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { KIND_LABELS, OFFERING_KINDS, SELECTABLE_KINDS, presentedKind } from '@/lib/format'

const RETIRED = /semi[-\s]private/i

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === '__pycache__' ? [] : sources(path)
    return /\.(ts|tsx|py|json)$/.test(name) ? [path] : []
  })
}

describe('a lesson for two to four players is a Group lesson', () => {
  it('is stored as semi_private and shown as Group; one player stays Private', () => {
    expect(OFFERING_KINDS).toEqual(['private', 'semi_private', 'group', 'hitting'])
    expect(OFFERING_KINDS.map(presentedKind)).toEqual(['private', 'group', 'group', 'hitting'])
    expect(KIND_LABELS).toEqual({ private: 'Private lesson', semi_private: 'Group lesson', group: 'Group lesson', hitting: 'Paid hitting' })
  })

  it('offers Private, Group and Paid hitting for a new lesson, each with its own name', () => {
    expect([...SELECTABLE_KINDS]).toEqual(['private', 'group', 'hitting'])
    expect(new Set(SELECTABLE_KINDS.map((kind) => KIND_LABELS[kind])).size).toBe(SELECTABLE_KINDS.length)
  })

  it('has the retired name in no source of the website', () => {
    const found = ['src', 'scripts', 'backend/scripts'].flatMap(sources).filter((file) => RETIRED.test(readFileSync(file, 'utf8')))
    expect(found).toEqual([])
  })
})
