import { getOAuthAuth } from '@/server/mcp/oauth/instance'

export async function GET(req: Request): Promise<Response> {
  return getOAuthAuth().handler(req)
}

export async function POST(req: Request): Promise<Response> {
  return getOAuthAuth().handler(req)
}
