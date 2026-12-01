import { NextResponse } from 'next/server'
import { appleTeamId } from '@/server/config'
import { appSiteAssociation } from '@/server/universal-links'

export function GET() {
  const teamId = appleTeamId()
  if (!teamId) return NextResponse.json({ error: 'Not configured' }, { status: 404 })
  return NextResponse.json(appSiteAssociation(teamId), {
    headers: { 'Cache-Control': 'public, max-age=3600' },
  })
}
