import type { Db } from '../db'

export interface TimelineRow {
  ts: Date
  source: string
  kind: string
  name: string
  userId: string | null
  sessionId: string | null
  requestId: string | null
  screen: string | null
  durationMs: number | null
  ok: boolean | null
  code: string | null
  props: Record<string, unknown>
}

export async function findUserId(db: Db, who: string): Promise<string | null> {
  const key = who.trim()
  if (/^usr_/.test(key)) return key
  if (key.startsWith('@')) {
    const [row] = await db.query<{ id: string }>(`SELECT id FROM users WHERE username = lower($1)`, [key.slice(1)])
    return row?.id ?? null
  }
  const digits = key.replace(/[^\d+]/g, '')
  const phone = digits.startsWith('+') ? digits : digits.length === 10 ? `+1${digits}` : `+${digits}`
  const [row] = await db.query<{ id: string }>(`SELECT id FROM users WHERE phone = $1`, [phone])
  return row?.id ?? null
}

export async function loadTimeline(db: Db, who: { userId?: string; sessionId?: string }, sinceMs: number, limit = 2000): Promise<TimelineRow[]> {
  const since = new Date(Date.now() - sinceMs)
  return db.query<TimelineRow>(
    `SELECT ts, source, kind, name, user_id AS "userId", session_id AS "sessionId", request_id AS "requestId", screen,
            duration_ms AS "durationMs", ok, code, props
       FROM activity_log
      WHERE ts >= $1
        AND (($2::text IS NOT NULL AND (user_id = $2 OR session_id IN (SELECT session_id FROM activity_log WHERE user_id = $2 AND ts >= $1 AND session_id IS NOT NULL)))
          OR ($3::text IS NOT NULL AND session_id = $3))
      ORDER BY ts, id
      LIMIT $4`,
    [since, who.userId ?? null, who.sessionId ?? null, limit])
}

const LABEL: Record<string, string> = { server: 'srv', job: 'job', stripe: 'stripe', dev: 'dev', web: 'web', ios: 'ios' }

function clock(ts: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone }).format(ts)
  return `${parts}.${String(ts.getMilliseconds()).padStart(3, '0')}`
}

function seconds(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`
}

function propText(props: Record<string, unknown>, skip: string[]): string {
  return Object.entries(props)
    .filter(([key]) => !skip.includes(key))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => (Array.isArray(value) ? `${key}=${value.join(',')}` : typeof value === 'boolean' ? (value ? key : `no ${key}`) : `${key}=${value}`))
    .join('  ')
}

function formatRow(row: TimelineRow, opts: { timeZone?: string; taps?: Map<string, string> } = {}): string {
  const server = row.kind === 'command' || row.kind === 'event'
  const source = server && (row.source === 'ios' || row.source === 'web') ? 'srv' : LABEL[row.source] ?? row.source
  const title = row.kind === 'screen' ? row.screen ?? row.name : row.name
  const cells = [clock(new Date(row.ts), opts.timeZone), source.padEnd(6), row.kind.padEnd(8), title.padEnd(row.kind === 'command' ? 22 : 0)]
  const props = row.props ?? {}
  if (row.kind === 'command') {
    cells.push(row.ok ? 'ok' : `failed ${row.code ?? ''}${props.reason ? ` (${props.reason})` : ''}${props.field ? ` field=${props.field}` : ''}`)
    if (row.durationMs != null) cells.push(seconds(row.durationMs))
    if (server && row.source !== 'server') cells.push(`from ${row.source}`)
    if (typeof props.action === 'string' && opts.taps?.has(props.action)) cells.push(`after tap ${opts.taps.get(props.action)}`)
    if (row.requestId) cells.push(`req ${row.requestId.slice(0, 8)}`)
    return cells.join('  ').trimEnd()
  }
  if (row.screen && row.kind !== 'screen') cells.push(`on ${row.screen}`)
  const text = propText(props, ['action', 'reason', 'field', 'status'])
  if (text) cells.push(text)
  if (row.code) cells.push(row.ok === false ? `failed ${row.code}` : row.code)
  if (row.durationMs != null) cells.push(row.kind === 'screen' ? `(${seconds(row.durationMs)} on the screen before)` : seconds(row.durationMs))
  return cells.filter(Boolean).join('  ').trimEnd()
}

export function formatTimeline(rows: TimelineRow[], opts: { timeZone?: string } = {}): string {
  if (!rows.length) return 'Nothing logged for that person in that time.'
  const taps = new Map<string, string>()
  for (const row of rows) if (row.kind === 'tap' && row.requestId) taps.set(row.requestId, row.name)
  return rows.map((row) => formatRow(row, { ...opts, taps })).join('\n')
}

export function parseSince(text: string | undefined): number {
  const m = /^(\d+)\s*(m|h|d)$/.exec((text ?? '24h').trim())
  if (!m) throw new Error('Use --since like 30m, 2h or 3d.')
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']
}
