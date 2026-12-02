const env = (name: string) => process.env[name]?.trim() || undefined

export type ActivitySink = 'table' | 'file' | 'otlp' | 'off'

function inTests(): boolean {
  return Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test'
}

export function activitySink(): ActivitySink {
  const raw = env('LOG_SINK')
  if (raw === 'table' || raw === 'file' || raw === 'otlp' || raw === 'off') return raw
  if (inTests() || process.env.NODE_ENV === 'production') return 'off'
  return 'table'
}

export function activityEnv(): string {
  return env('LOG_ENV') || process.env.NODE_ENV || 'development'
}

export function activityRetentionDays(): number {
  const days = Math.floor(Number(env('LOG_RETENTION_DAYS')))
  return days > 0 ? days : 30
}

export function activityFlushMode(): 'batch' | 'per-request' {
  return env('LOG_FLUSH') === 'per-request' ? 'per-request' : 'batch'
}

export function activityFile(): string {
  return env('LOG_FILE') || '.activity/activity.jsonl'
}

export function activityOtlp(): { endpoint: string; headers: Record<string, string>; salt: string } | null {
  const endpoint = env('LOG_ENDPOINT')
  const salt = env('LOG_ID_SALT')
  if (!endpoint || !salt) return null
  const headers: Record<string, string> = {}
  for (const pair of (env('LOG_HEADERS') ?? '').split(',')) {
    const at = pair.indexOf('=')
    if (at > 0) headers[pair.slice(0, at).trim()] = pair.slice(at + 1).trim()
  }
  return { endpoint, headers, salt }
}
