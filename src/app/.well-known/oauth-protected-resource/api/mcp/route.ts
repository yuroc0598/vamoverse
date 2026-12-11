import { protectedResourceHandler } from 'mcp-handler'
import { oauthIssuer } from '@/server/mcp/oauth/config'

// Issuer is Better Auth's baseURL including basePath ({APP_URL}/api/oauth).
const handler = protectedResourceHandler({ authServerUrls: [oauthIssuer()] })

export async function GET(req: Request) {
  return handler(req)
}
