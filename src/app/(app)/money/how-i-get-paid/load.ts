import type { runAs } from '@/server/commands/run'

export async function loadHowIGetPaid(run: ReturnType<typeof runAs>, returned: boolean) {
  if (!returned) {
    const [settings, paid] = await Promise.all([run('provider.settings', {}), run('payHow.get', {})])
    return { settings, paid }
  }
  const settings = { ...(await run('provider.settings', {})), ...(await run('payouts.refresh', {})) }
  const paid = await run('payHow.get', {})
  return { settings, paid }
}
