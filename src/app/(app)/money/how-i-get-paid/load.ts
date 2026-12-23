import { ask } from '@/web/ask'
import { getCoachSettings, getPayMethods, refreshPayouts } from '@/api/sdk.gen'

export async function loadHowIGetPaid(returned: boolean) {
  if (!returned) {
    const [settings, paid] = await Promise.all([ask(getCoachSettings), ask(getPayMethods)])
    return { settings, paid }
  }
  const settings = await ask(getCoachSettings)
  const refreshed = await ask(refreshPayouts)
  const paid = await ask(getPayMethods)
  return { settings: { ...settings, chargesEnabled: refreshed.chargesEnabled, payoutsEnabled: refreshed.payoutsEnabled }, paid }
}
