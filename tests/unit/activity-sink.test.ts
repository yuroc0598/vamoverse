import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { enqueueActivity, flushActivity, hashId, otlpBody } from '@/server/activity/sink'

const PREV_LOG_SINK = process.env.LOG_SINK
const PREV_LOG_FILE = process.env.LOG_FILE
afterEach(() => {
  if (PREV_LOG_SINK === undefined) delete process.env.LOG_SINK; else process.env.LOG_SINK = PREV_LOG_SINK
  if (PREV_LOG_FILE === undefined) delete process.env.LOG_FILE; else process.env.LOG_FILE = PREV_LOG_FILE
})

describe('where activity goes', () => {
  it('the cloud format hashes every id with the salt, so the vendor cannot match a row to a real person or child', () => {
    const body = otlpBody([{ ts: new Date('2026-12-02T18:00:00Z'), source: 'ios', kind: 'event', name: 'booking.created', userId: 'usr_abc123', ok: true,
      props: { playerIds: ['ply_kid1', 'ply_kid2'], bookingId: 'bkg_77', method: 'card' } }], 'salt-1', 'production')
    const text = JSON.stringify(body)
    for (const raw of ['usr_abc123', 'ply_kid1', 'ply_kid2', 'bkg_77']) expect(text).not.toContain(raw)
    expect(text).toContain(hashId('ply_kid1', 'salt-1'))
    expect(hashId('ply_kid1', 'salt-1')).not.toBe(hashId('ply_kid1', 'salt-2'))
    const record = body.resourceLogs[0].scopeLogs[0].logRecords[0]
    expect(record).toMatchObject({ timeUnixNano: '1796234400000000000', severityText: 'INFO', body: { stringValue: 'booking.created' } })
    expect(record.attributes).toContainEqual({ key: 'props.method', value: { stringValue: 'card' } })
  })

  it('LOG_SINK=file writes one JSON line per row', async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'activity-')), 'a.jsonl')
    process.env.LOG_SINK = 'file'
    process.env.LOG_FILE = file
    enqueueActivity({ ts: new Date(), source: 'web', kind: 'tap', name: 'me.editName', props: { count: 1 } })
    enqueueActivity({ ts: new Date(), source: 'web', kind: 'screen', name: 'screen', screen: 'find' })
    await flushActivity()
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    expect(lines).toMatchObject([{ kind: 'tap', name: 'me.editName', props: { count: 1 } }, { kind: 'screen', screen: 'find' }])
  })
})
