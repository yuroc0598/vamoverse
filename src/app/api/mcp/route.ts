import { mcpApiHandler } from './[transport]/route'

// Bare address: same Streamable-HTTP handler, same connector kill-switch.
export async function POST(req: Request) {
  return mcpApiHandler(req)
}

export async function GET(req: Request) {
  return mcpApiHandler(req)
}

export async function DELETE(req: Request) {
  return mcpApiHandler(req)
}
