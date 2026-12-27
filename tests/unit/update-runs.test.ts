import { describe, expect, it } from 'vitest'
import { groupUpdates, runSummary, type RunSource } from '@/lib/update-runs'

const LA = 'America/Los_Angeles'
const ALL_LOADED = { older: false, newer: false }
let n = 0
const upd = (at: string, title = 'Lesson moved', id = `u${++n}`): RunSource => ({ id, kind: 'system', createdAt: at, update: { kind: 'booking_moved', title } })
const text = (at: string, id = `t${++n}`): RunSource => ({ id, kind: 'text', createdAt: at })
const legacy = (at: string, id = `l${++n}`): RunSource => ({ id, kind: 'system', createdAt: at, update: null })
const shape = (list: RunSource[], cut = ALL_LOADED, zone = LA) => groupUpdates(list, zone, cut).map((e) => (e.type === 'run' ? `run:${e.items.length}` : 'row'))

describe('groupUpdates', () => {
  it('never folds a change card into a run', () => {
    const card = (at: string, id: string): RunSource => ({ id, kind: 'system', createdAt: at, update: { kind: 'change_request', title: 'Alex asks to change the time', change: { changeId: 'chg_1' } } })
    expect(shape([upd('2026-12-04T18:00:00Z'), card('2026-12-04T19:00:00Z', 'c1'), upd('2026-12-04T20:00:00Z')])).toEqual(['row', 'row', 'row'])
    expect(shape([card('2026-12-04T18:00:00Z', 'c1'), card('2026-12-04T19:00:00Z', 'c2')])).toEqual(['row', 'row'])
  })

  it('keeps every card outside the fold: join, lesson requests and co-host invites end the run', () => {
    const plain = (i: number): RunSource => upd(`2026-12-04T${String(i).padStart(2, '0')}:00:00Z`, 'Lesson cancelled', `p${i}`)
    const eleven = Array.from({ length: 11 }, (_, i) => plain(i + 8))
    const join = { id: 'j1', kind: 'system', createdAt: '2026-12-04T19:00:00Z', update: { kind: 'join_request', title: 'Maya asked to join', join: { requestId: 'bkg_1' } } } as RunSource
    const lesson = { id: 'l1', kind: 'system', createdAt: '2026-12-04T19:00:00Z', update: { kind: 'lesson_request', title: 'Ken asked for a lesson', lessonRequest: { requestId: 'lrq_1' } } } as RunSource
    const cohost = { id: 'h1', kind: 'system', createdAt: '2026-12-04T19:00:00Z', update: { kind: 'host_invite', title: 'Maria invited you', cohostInvite: { hostId: 'host_1' } } } as RunSource
    expect(shape([...eleven, join])).toEqual(['run:11', 'row'])
    expect(shape([...eleven, lesson])).toEqual(['run:11', 'row'])
    expect(shape([...eleven, cohost])).toEqual(['run:11', 'row'])
  })

  it('collapses 2 or more adjacent typed updates on one local day and keeps a single one inline', () => {
    expect(shape([upd('2026-12-04T18:00:00Z')])).toEqual(['row'])
    expect(shape([upd('2026-12-04T18:00:00Z'), upd('2026-12-04T19:00:00Z')])).toEqual(['run:2'])
    expect(shape([upd('2026-12-04T18:00:00Z'), upd('2026-12-04T19:00:00Z'), upd('2026-12-04T20:00:00Z')])).toEqual(['run:3'])
    expect(shape([])).toEqual([])
  })

  it('ends a run at a human message, a legacy booked line, or a change of local day', () => {
    expect(shape([upd('2026-12-04T18:00:00Z'), upd('2026-12-04T18:30:00Z'), text('2026-12-04T19:00:00Z'), upd('2026-12-04T19:30:00Z'), upd('2026-12-04T20:00:00Z')])).toEqual(['run:2', 'row', 'run:2'])
    expect(shape([upd('2026-12-04T18:00:00Z'), legacy('2026-12-04T18:30:00Z'), upd('2026-12-04T19:00:00Z')])).toEqual(['row', 'row', 'row'])
    expect(shape([upd('2026-12-03T18:00:00Z'), upd('2026-12-03T19:00:00Z'), upd('2026-12-04T18:00:00Z')])).toEqual(['run:2', 'row'])
  })

  it('splits at the viewer’s local midnight, not UTC midnight, and across DST changes', () => {
    expect(shape([upd('2026-12-05T07:30:00Z'), upd('2026-12-05T08:30:00Z')])).toEqual(['row', 'row'])
    expect(shape([upd('2026-12-05T08:30:00Z'), upd('2026-12-05T20:30:00Z')])).toEqual(['run:2'])
    expect(shape([upd('2026-12-05T07:30:00Z'), upd('2026-12-05T08:30:00Z')], ALL_LOADED, 'UTC')).toEqual(['run:2'])
    expect(shape([upd('2026-03-08T08:30:00Z'), upd('2026-03-09T06:30:00Z')])).toEqual(['run:2'])
    expect(shape([upd('2026-03-09T06:30:00Z'), upd('2026-03-09T07:30:00Z')])).toEqual(['row', 'row'])
    expect(shape([upd('2026-11-01T07:30:00Z'), upd('2026-11-02T07:30:00Z')])).toEqual(['run:2'])
    expect(shape([upd('2026-11-02T07:30:00Z'), upd('2026-11-02T08:30:00Z')])).toEqual(['row', 'row'])
  })

  it('keeps a run inline when the loaded window can cut it at either end', () => {
    const list = [upd('2026-12-04T18:00:00Z'), upd('2026-12-04T19:00:00Z'), text('2026-12-04T20:00:00Z'), upd('2026-12-04T21:00:00Z'), upd('2026-12-04T21:30:00Z')]
    expect(shape(list, { older: true, newer: false })).toEqual(['row', 'row', 'row', 'run:2'])
    expect(shape(list, { older: false, newer: true })).toEqual(['run:2', 'row', 'row', 'row'])
    expect(shape(list, { older: true, newer: true })).toEqual(['row', 'row', 'row', 'row', 'row'])
    expect(shape(list, ALL_LOADED)).toEqual(['run:2', 'row', 'run:2'])
  })

  it('keeps invitations visible: invite updates split runs and never count toward them', () => {
    const inv = (at: string, id = `v${++n}`): RunSource => ({ id, kind: 'system', createdAt: at, update: { kind: 'invite', title: 'Leo invited' } })
    expect(shape([inv('2026-12-04T18:00:00Z'), inv('2026-12-04T19:00:00Z')])).toEqual(['row', 'row'])
    expect(shape([upd('2026-12-04T18:00:00Z'), inv('2026-12-04T18:30:00Z'), upd('2026-12-04T19:00:00Z'), upd('2026-12-04T19:30:00Z')])).toEqual(['row', 'row', 'run:2'])
  })

  it('dedupes by row id and never counts a row twice', () => {
    const a = upd('2026-12-04T18:00:00Z', 'Lesson moved', 'same')
    expect(shape([a, { ...a }, upd('2026-12-04T19:00:00Z')])).toEqual(['run:2'])
    expect(shape([a, { ...a }])).toEqual(['row'])
  })

  it('treats an update without a usable kind or title, or on a text row, as an ordinary row', () => {
    const noTitle = { id: 'x1', kind: 'system', createdAt: '2026-12-04T18:00:00Z', update: { kind: 'booking_moved', title: '  ' } } as RunSource
    const noKind = { id: 'x2', kind: 'system', createdAt: '2026-12-04T18:30:00Z', update: { kind: '', title: 'Lesson moved' } } as RunSource
    const onText = { id: 'x3', kind: 'text', createdAt: '2026-12-04T19:00:00Z', update: { kind: 'booking_moved', title: 'Lesson moved' } } as RunSource
    expect(shape([noTitle, noKind, onText, upd('2026-12-04T19:30:00Z')])).toEqual(['row', 'row', 'row', 'row'])
  })

  it('keeps chronology and the first record id plus the civil date as the run key', () => {
    const out = groupUpdates([upd('2026-12-04T18:00:00Z', 'A', 'first'), upd('2026-12-04T19:00:00Z', 'B', 'second')], LA, ALL_LOADED)
    expect(out).toHaveLength(1)
    const run = out[0]
    expect(run.type === 'run' && run.key).toBe('first:2026-12-04')
    expect(run.type === 'run' && run.items.map((i) => i.id)).toEqual(['first', 'second'])
  })
})

describe('runSummary', () => {
  it('lists the first three titles and counts the rest', () => {
    expect(runSummary(['A', 'B'])).toBe('A, B')
    expect(runSummary(['A', 'B', 'C'])).toBe('A, B, C')
    expect(runSummary(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C +2')
  })
})
