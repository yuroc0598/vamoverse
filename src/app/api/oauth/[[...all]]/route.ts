import { getOAuthAuth } from '@/server/mcp/oauth/instance'
import { connectorOffResponse } from '@/server/modules/connect/flag'

export async function GET(req: Request): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  return getOAuthAuth().handler(req)
}

export async function POST(req: Request): Promise<Response> {
  const off = connectorOffResponse()
  if (off) return off
  return getOAuthAuth().handler(req)
}
