import { protectedResourceHandler } from 'mcp-handler'
import { oauthIssuer } from '@/server/mcp/oauth/config'
import { connectorOffResponse } from '@/server/modules/connect/flag'

// Issuer is Better Auth's baseURL including basePath ({APP_URL}/api/oauth).
const handler = protectedResourceHandler({ authServerUrls: [oauthIssuer()] })

export async function GET(req: Request) {
  const off = connectorOffResponse()
  if (off) return off
  return handler(req)
}
