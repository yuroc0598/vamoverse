import { parseArgs } from 'node:util'
import { closeDb, db } from '../src/server/db'
import { findUserId, formatTimeline, loadTimeline, parseSince } from '../src/server/activity/timeline'

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { user: { type: 'string' }, session: { type: 'string' }, since: { type: 'string' }, limit: { type: 'string' }, tz: { type: 'string' } } })
  if (!values.user && !values.session) throw new Error('Use --user <usr_… | +phone | @username> or --session <id>, and optionally --since 2h.')
  const userId = values.user ? await findUserId(db, values.user) : undefined
  if (values.user && !userId) throw new Error(`No account matches ${values.user}.`)
  const rows = await loadTimeline(db, { userId: userId ?? undefined, sessionId: values.session }, parseSince(values.since), Number(values.limit) || 2000)
  console.log(formatTimeline(rows, { timeZone: values.tz }))
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(closeDb)
