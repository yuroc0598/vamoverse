import { createMcpHandler, withMcpAuth } from 'mcp-handler'
import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { secret } from '@/server/config'
import { db } from '@/server/db'
import { loadActor } from '@/server/modules/users/accounts'
import {
  assertAdultMcpActor,
  logMcpAudit,
  MINOR_CONSENT_REQUIRED,
  verifyAdapter,
  verifyToken,
  type AuthedRequest,
  type McpRole,
  type ToolDeps,
} from '@/server/mcp/auth'
import { coachToolRoles, registerCoachTools } from '@/server/mcp/tools/coach'
import { hitterToolRoles, registerHitterTools } from '@/server/mcp/tools/hitter'
import { parentToolDefs, registerParentTools } from '@/server/mcp/tools/parent'
import { playerToolDefs, registerPlayerTools } from '@/server/mcp/tools/player'
import { oauthTokenSource } from '@/server/mcp/oauth/tokens'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export const MCP_RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource/api/mcp'

const deps: ToolDeps = { db, draftSecret: secret('MCP_DRAFT_SECRET') }

const TOOL_ROLES: Record<string, McpRole[]> = {
  ping: ['coach', 'player', 'parent', 'hitter'],
  ...coachToolRoles,
  ...hitterToolRoles,
  ...Object.fromEntries(playerToolDefs.map((d) => [d.name, ['player'] as McpRole[]])),
  ...Object.fromEntries(parentToolDefs.map((d) => [d.name, ['parent'] as McpRole[]])),
}

function bearerOf(extra: unknown): string | undefined {
  const ex = extra as unknown as { http?: { authInfo?: { token?: string } }; authInfo?: { token?: string } }
  return ex?.http?.authInfo?.token ?? ex?.authInfo?.token
}

function registerTools(server: McpServer) {
  server.registerTool('ping', { description: 'Liveness probe for the Vamoverse MCP server.', inputSchema: z.object({}) }, async () => ({
    content: [{ type: 'text', text: 'pong' }],
  }))
  registerCoachTools(server, deps)
  registerHitterTools(server, deps)
  registerPlayerTools(server, deps)
  registerParentTools(server, deps)
  // SDK-pin flag: relies on @modelcontextprotocol/server 2.5.0 internals
  // (eager tools/list handler + _getRequestHandler). Re-verify on any SDK bump;
  // if the eager handler ever disappears this fails CLOSED (empty list).
  const low = server.server as unknown as {
    setRequestHandler: (m: string, h: (req: never, extra: never) => Promise<unknown>) => void
    _getRequestHandler: (m: string) => ((req: never, extra: never) => Promise<unknown>) | undefined
  }
  let listTools: ((req: never, extra: never) => Promise<unknown>) | undefined
  let callTool: ((req: never, extra: never) => Promise<unknown>) | undefined
  try {
    listTools = low._getRequestHandler('tools/list')
    callTool = low._getRequestHandler('tools/call')
    low.setRequestHandler('tools/list', (async (req: never, extra: never) => {
      if (!listTools) return { tools: [] }
      const out = (await listTools(req, extra)) as { tools: { name: string }[] }
      const token = bearerOf(extra)
      const verified = token ? await verifyToken(db, token, oauthTokenSource(db)) : null
      const roles = new Set(verified?.roles ?? [])
      return { ...out, tools: out.tools.filter((t) => (TOOL_ROLES[t.name] ?? []).some((r) => roles.has(r))) }
    }) as never)
    // Transport shape: mcp-handler exposes AuthInfo at extra.http.authInfo, but several
    // tool runners also accept top-level extra.authInfo (direct-call tests). Mirror it so
    // every tool file works unchanged over both paths.
    low.setRequestHandler('tools/call', (async (req: never, extra: never) => {
      if (!callTool) throw new Error('tools/call handler missing')
      const ex = extra as unknown as { http?: { authInfo?: unknown } }
      return callTool(req, { ...(ex as object), authInfo: ex.http?.authInfo } as never)
    }) as never)
  } catch (error) {
    console.error('mcp tools filter install failed:', error instanceof Error ? error.message : String(error))
  }
}

const dispatch = createMcpHandler(registerTools)

async function guarded(req: Request): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  const auth = (req as AuthedRequest).auth
  if (!auth) return dispatch(req)
  const actor = await loadActor(db, auth.userId)
  if (!actor) {
    await logMcpAudit(db, { userId: auth.userId, tool: 'mcp', command: 'auth', status: 'denied', errorReason: 'unknown_actor' })
    return Response.json({ error: 'unknown_actor' }, { status: 403 })
  }
  try {
    await assertAdultMcpActor(db, actor)
  } catch {
    await logMcpAudit(db, { userId: actor.userId, tool: 'mcp', command: 'auth', status: 'denied', errorReason: MINOR_CONSENT_REQUIRED })
    return Response.json({ error: MINOR_CONSENT_REQUIRED }, { status: 403 })
  }
  return dispatch(req)
}

const authed = withMcpAuth(guarded, verifyAdapter(db, oauthTokenSource(db)), {
  required: true,
  requiredScopes: ['read'],
  resourceMetadataPath: MCP_RESOURCE_METADATA_PATH,
})

export async function mcpApiHandler(req: Request): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  return authed(req)
}

export async function POST(req: Request) {
  return mcpApiHandler(req)
}

export async function GET(req: Request) {
  return mcpApiHandler(req)
}
