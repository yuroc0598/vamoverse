import { after, type NextRequest } from 'next/server'
import { isUuid } from '@/lib/activity'
import { activityFlushMode, activitySink } from './config'
import { flushActivity } from './sink'

const APP_VERSION = /^[A-Za-z0-9 ._()/-]{1,40}$/

export function activityTrace(req: NextRequest): { sessionId: string | null; actionId: string | null; appVersion: string | null } {
  const session = req.headers.get('x-vamo-session')
  const app = req.headers.get('x-vamo-app')
  const action = req.headers.get('x-vamo-action')
  return { sessionId: isUuid(session) ? session.toLowerCase() : null, actionId: isUuid(action) ? action.toLowerCase() : null, appVersion: app && APP_VERSION.test(app) ? app : null }
}

export function afterActivity(): void {
  if (activitySink() !== 'off' && activityFlushMode() === 'per-request') after(() => flushActivity())
}
