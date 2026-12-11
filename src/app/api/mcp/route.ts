import { mcpApiHandler } from './[transport]/route'

// Bare address (`connect.clients[].mcpUrl`): same Streamable-HTTP handler,
// same flag/OAuth gates. The /api/mcp/[transport] route is unchanged.
export async function POST(req: Request) {
  return mcpApiHandler(req)
}

export async function GET(req: Request) {
  return mcpApiHandler(req)
}

export async function DELETE(req: Request) {
  return mcpApiHandler(req)
}
