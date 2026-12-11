import { db } from '../src/server/db'
import { runAs } from '../src/server/commands/run'
import { loadActor } from '../src/server/modules/users/accounts'
import { assertCalendarFixtureEnv } from './calendar-fixture'

// 6.6 connector (C-frame) seed states: the OAuth assistant clients plus Alex's
// two mock connections (Claude read-and-change, ChatGPT read-only) and one
// Maya→Alex message marked sent via her agent (mcp:Claude). Everyone else
// (Maya, Dave, Sam, Priya, Nina) holds no grants: the C4 empty state.
// Idempotent: every row is compare-then-written, so a rerun writes nothing
// (Claude's "last used today" re-pins only when the lane date has changed).

const CONNECT_CLIENTS = [
  { clientId: 'claude', name: 'Claude', scopes: ['read', 'write'] },
  { clientId: 'chatgpt', name: 'ChatGPT', scopes: ['read', 'write'] },
  { clientId: 'other', name: 'Other assistant', scopes: ['read', 'write'] },
]

// Mock dates (PT): Claude connected Dec 3, ChatGPT Nov 28 (last used Dec 8,
// 7:40 PM). Claude's last use is "today, 9:12 AM" of the lane date.
const CLAUDE_CONNECTED_AT = '2026-12-03T17:00:00.000Z'
const CHATGPT_CONNECTED_AT = '2026-11-28T17:00:00.000Z'
const CHATGPT_LAST_USED_AT = '2026-12-09T03:40:00.000Z'

const MAYA_AGENT_MESSAGE = 'Hi Alex, can Leo move his Thursday lesson to 6 PM?'

const actorByEmail = async (email: string) => {
  const [u] = await db.query<{ id: string }>(`SELECT id FROM users WHERE lower(email) = $1`, [email])
  if (!u) throw new Error(`Connector fixture stopped: ${email} is missing.`)
  const actor = await loadActor(db, u.id)
  if (!actor) throw new Error(`Connector fixture stopped: no actor for ${email}.`)
  return actor
}

// Today 9:12 AM PT of the seed run, as UTC ISO (December = PST, UTC-8).
const today912PT = (): string => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)!.value
  return `${get('year')}-${get('month')}-${get('day')}T17:12:00.000Z`
}

export async function seedConnectorClients(): Promise<{ clients: string[] }> {
  assertCalendarFixtureEnv()
  const done: string[] = []
  for (const c of CONNECT_CLIENTS) {
    const [row] = await db.query<{ name: string | null; scopes: unknown; disabled: boolean | null }>(
      `SELECT name, scopes, disabled FROM "oauthClient" WHERE "clientId" = $1`, [c.clientId])
    const scopesOk = Array.isArray(row?.scopes) && (row.scopes as string[]).join(',') === c.scopes.join(',')
    if (row && (row.name ?? null) === c.name && scopesOk && row.disabled !== true) { done.push(c.clientId); continue }
    await db.query(
      `INSERT INTO "oauthClient" (id, "clientId", name, scopes, "redirectUris", disabled)
       VALUES ($1, $2, $3, $4::jsonb, '[]'::jsonb, false)
       ON CONFLICT ("clientId") DO UPDATE SET name = EXCLUDED.name, scopes = EXCLUDED.scopes, disabled = false`,
      [`oac-${c.clientId}`, c.clientId, c.name, JSON.stringify(c.scopes)])
    done.push(c.clientId)
  }
  return { clients: done }
}

const sameScopes = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',')

const ensureGrant = async (userId: string, clientId: string, clientName: string, scopes: string[],
    createdAt: string, lastUsedAt: string | null): Promise<boolean> => {
  const [row] = await db.query<{ name: string; scopes: string[]; created: Date; used: Date | null }>(
    `SELECT client_name AS name, scopes, created_at AS created, last_used_at AS used
     FROM assistant_grants WHERE user_id = $1 AND client_id = $2 AND revoked_at IS NULL`, [userId, clientId])
  const createdMs = Date.parse(createdAt)
  const usedMs = lastUsedAt ? Date.parse(lastUsedAt) : null
  if (row && row.name === clientName && sameScopes(row.scopes, scopes) &&
      row.created.getTime() === createdMs &&
      (row.used ? row.used.getTime() : null) === usedMs) return false
  await db.query(
    `INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, '{}', $5::timestamptz, $6::timestamptz)
     ON CONFLICT (user_id, client_id)
     DO UPDATE SET client_name = EXCLUDED.client_name, scopes = EXCLUDED.scopes, roles = '{}',
       revoked_at = NULL, created_at = EXCLUDED.created_at, last_used_at = EXCLUDED.last_used_at`,
    [userId, clientId, clientName, scopes, new Date(createdMs).toISOString(), usedMs === null ? null : new Date(usedMs).toISOString()])
  return true
}

export async function seedConnectorStates(): Promise<{ alex: string[]; mayaMessageId: string }> {
  assertCalendarFixtureEnv()
  await seedConnectorClients()
  const alex = await actorByEmail('alex@demo.vamoverse.app')
  const touched: string[] = []
  if (await ensureGrant(alex.userId, 'claude', 'Claude', ['read', 'write'], CLAUDE_CONNECTED_AT, today912PT())) touched.push('claude')
  if (await ensureGrant(alex.userId, 'chatgpt', 'ChatGPT', ['read'], CHATGPT_CONNECTED_AT, CHATGPT_LAST_USED_AT)) touched.push('chatgpt')

  // Maya→Alex agent-sent message (C16/C17): via their direct thread.
  const maya = await actorByEmail('maya@demo.vamoverse.app')
  const thread = await runAs(maya)('messages.start', { userId: alex.userId }) as unknown as { threadId: string }
  const [have] = await db.query<{ id: string }>(
    `SELECT m.id FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
     WHERE m.conversation_id = $1 AND m.sender_user_id = $2 AND m.sent_via LIKE 'mcp:%' LIMIT 1`,
    [thread.threadId, maya.userId])
  if (have) return { alex: touched, mayaMessageId: have.id }
  const sent = await runAs(maya)('messages.send', { threadId: thread.threadId, body: MAYA_AGENT_MESSAGE }) as unknown as { id?: string; message?: { id: string } }
  const messageId = sent.id ?? sent.message?.id
  if (!messageId) throw new Error('Connector fixture stopped: the agent message did not return an id.')
  await db.query(`UPDATE messages SET sent_via = 'mcp:Claude' WHERE id = $1`, [messageId])
  return { alex: touched, mayaMessageId: messageId }
}
