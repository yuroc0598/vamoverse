import { NextResponse, type NextRequest } from 'next/server'
import { db } from '@/server/db'
import { handleSmsHook } from '@/server/modules/users/sms-hook'

export async function POST(req: NextRequest) {
  const reply = await handleSmsHook(db, process.env.SEND_SMS_HOOK_SECRET?.trim() || undefined, {
    id: req.headers.get('webhook-id'), timestamp: req.headers.get('webhook-timestamp'), signature: req.headers.get('webhook-signature'),
  }, await req.text())
  return reply.body ? NextResponse.json(reply.body, { status: reply.status }) : new NextResponse(null, { status: 200 })
}
