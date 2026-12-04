import { qrCode } from '@/lib/adult-qr'

export type QrResult = { kind: 'data'; value: unknown } | { kind: 'signIn' | 'unavailable' }
type QrAction = 'qr.mine' | 'qr.resolve' | 'qr.connect'

export async function qrCommand(action: QrAction, code: string | null, boundary: string, signal: AbortSignal): Promise<QrResult> {
  if (!boundary || (action !== 'qr.mine' && !qrCode(code))) return { kind: 'unavailable' }
  try {
    const response = await fetch(`/api/commands/${action}`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-vamo-qr-session': boundary },
      body: JSON.stringify(action === 'qr.mine' ? {} : { code }),
    })
    if (response.status === 401) return { kind: 'signIn' }
    if (!response.ok) return { kind: 'unavailable' }
    const envelope = await response.json()
    return { kind: 'data', value: envelope?.data }
  } catch {
    return { kind: 'unavailable' }
  }
}
