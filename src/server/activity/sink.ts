import { createHmac } from 'crypto'
import { appendFile, mkdir } from 'fs/promises'
import path from 'path'
import { db } from '../db'
import { isId, type ActivityKind, type ActivitySource, type Props, type PropValue } from '@/lib/activity'
import { activityEnv, activityFile, activityFlushMode, activityOtlp, activitySink } from './config'

export interface ActivityRow {
  ts: Date
  source: ActivitySource
  kind: ActivityKind
  name: string
  userId?: string | null
  sessionId?: string | null
  requestId?: string | null
  screen?: string | null
  durationMs?: number | null
  ok?: boolean | null
  code?: string | null
  appVersion?: string | null
  props?: Props
}

const BATCH_MS = 1000
const BATCH_ROWS = 200
const COLUMNS = ['ts', 'env', 'source', 'kind', 'name', 'user_id', 'session_id', 'request_id', 'screen', 'duration_ms', 'ok', 'code', 'app_version', 'props']

interface State { rows: ActivityRow[]; timer: ReturnType<typeof setTimeout> | null; flushing: Promise<void> }
const store = globalThis as typeof globalThis & { vamoActivity?: State }

function state(): State {
  store.vamoActivity ??= { rows: [], timer: null, flushing: Promise.resolve() }
  return store.vamoActivity
}

const PERSON = /^(usr|ply)_/

export function subjectsOf(props: Props | undefined): string[] {
  const found = new Set<string>()
  for (const value of Object.values(props ?? {})) {
    for (const v of Array.isArray(value) ? value : [value]) if (typeof v === 'string' && PERSON.test(v) && isId(v)) found.add(v)
  }
  return [...found]
}

export function enqueueActivity(row: ActivityRow): void {
  if (activitySink() === 'off') return
  const s = state()
  const subjects = subjectsOf(row.props)
  s.rows.push(subjects.length ? { ...row, props: { ...row.props, subjects } } : row)
  if (s.rows.length >= BATCH_ROWS) void flushActivity()
  else if (!s.timer && activityFlushMode() === 'batch') {
    s.timer = setTimeout(() => void flushActivity(), BATCH_MS)
    s.timer.unref?.()
  }
}

export function pendingActivity(): readonly ActivityRow[] {
  return state().rows
}

export function dropPendingActivity(match: (row: ActivityRow) => boolean): void {
  const s = state()
  s.rows = s.rows.filter((row) => !match(row))
}

export function settleActivity(): Promise<void> {
  return state().flushing
}

export function flushActivity(): Promise<void> {
  const s = state()
  if (s.timer) clearTimeout(s.timer)
  s.timer = null
  const rows = s.rows
  s.rows = []
  s.flushing = s.flushing.then(() => (rows.length ? write(rows) : undefined)).catch((error) => {
    console.warn(JSON.stringify({ level: 'warn', event: 'activity.flush_failed', ts: new Date().toISOString(), context: { rows: rows.length, error: error instanceof Error ? error.message : String(error) } }))
  })
  return s.flushing
}

async function write(rows: ActivityRow[]): Promise<void> {
  const sink = activitySink()
  if (sink === 'table') return writeTable(rows)
  if (sink === 'file') return writeFile(rows)
  if (sink === 'otlp') return writeOtlp(rows)
}

function values(row: ActivityRow, env: string): unknown[] {
  return [row.ts, env, row.source, row.kind, row.name.slice(0, 80), row.userId ?? null, row.sessionId ?? null, row.requestId ?? null, row.screen ?? null,
    row.durationMs == null ? null : Math.max(0, Math.round(row.durationMs)), row.ok ?? null, row.code ?? null, row.appVersion ?? null, JSON.stringify(row.props ?? {})]
}

async function writeTable(rows: ActivityRow[]): Promise<void> {
  const env = activityEnv()
  const params: unknown[] = []
  const tuples = rows.map((row) => {
    const start = params.length
    params.push(...values(row, env))
    return `(${COLUMNS.map((_, i) => `$${start + i + 1}`).join(', ')})`
  })
  await db.query(`INSERT INTO activity_log (${COLUMNS.join(', ')}) VALUES ${tuples.join(', ')}`, params)
}

function plain(row: ActivityRow, env: string): Record<string, unknown> {
  const cells = values(row, env)
  return Object.fromEntries(COLUMNS.map((column, i) => [column, column === 'props' ? row.props ?? {} : cells[i]]))
}

async function writeFile(rows: ActivityRow[]): Promise<void> {
  const file = path.resolve(activityFile())
  await mkdir(path.dirname(file), { recursive: true })
  const env = activityEnv()
  await appendFile(file, rows.map((row) => JSON.stringify(plain(row, env))).join('\n') + '\n')
}

export function hashId(value: string, salt: string): string {
  return `${value.slice(0, 3)}_${createHmac('sha256', salt).update(value).digest('hex').slice(0, 24)}`
}

function hashed(value: PropValue, salt: string): PropValue {
  if (Array.isArray(value)) return value.map((v) => (isId(v) ? hashId(v, salt) : v))
  return isId(value) ? hashId(value, salt) : value
}

type OtlpValue = { stringValue: string } | { boolValue: boolean } | { doubleValue: number } | { arrayValue: { values: OtlpValue[] } }

function otlpValue(value: PropValue): OtlpValue {
  if (Array.isArray(value)) return { arrayValue: { values: value.map(otlpValue) } }
  if (typeof value === 'boolean') return { boolValue: value }
  if (typeof value === 'number') return { doubleValue: value }
  return { stringValue: value }
}

export function otlpBody(rows: ActivityRow[], salt: string, env: string) {
  return {
    resourceLogs: [{
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'vamoverse' } }, { key: 'deployment.environment', value: { stringValue: env } }] },
      scopeLogs: [{
        scope: { name: 'vamoverse.activity' },
        logRecords: rows.map((row) => {
          const fields: Record<string, PropValue | null | undefined> = {
            source: row.source, kind: row.kind, user_id: row.userId ? hashId(row.userId, salt) : null, session_id: row.sessionId, request_id: row.requestId,
            screen: row.screen, duration_ms: row.durationMs, ok: row.ok, code: row.code, app_version: row.appVersion,
          }
          for (const [key, value] of Object.entries(row.props ?? {})) fields[`props.${key}`] = hashed(value, salt)
          return {
            timeUnixNano: String(row.ts.getTime() * 1_000_000),
            severityText: row.kind === 'error' || row.kind === 'crash' || row.ok === false ? 'WARN' : 'INFO',
            body: { stringValue: row.name },
            attributes: Object.entries(fields).filter((e): e is [string, PropValue] => e[1] != null).map(([key, value]) => ({ key, value: otlpValue(value) })),
          }
        }),
      }],
    }],
  }
}

async function writeOtlp(rows: ActivityRow[]): Promise<void> {
  const otlp = activityOtlp()
  if (!otlp) throw new Error('LOG_SINK=otlp needs LOG_ENDPOINT and LOG_ID_SALT')
  const response = await fetch(otlp.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...otlp.headers },
    body: JSON.stringify(otlpBody(rows, otlp.salt, activityEnv())),
  })
  if (!response.ok) throw new Error(`OTLP endpoint answered ${response.status}`)
}
