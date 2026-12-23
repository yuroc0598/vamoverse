import { ApiError } from '@/lib/api'
import { send } from '@/lib/client/actions'
import { connectByQr, getMyQr, resolveQr } from '@/api/sdk.gen'
import { qrCode } from '@/lib/adult-qr'

export type QrResult = { kind: 'data'; value: unknown } | { kind: 'signIn' | 'unavailable' }
type QrAction = 'qr.mine' | 'qr.resolve' | 'qr.connect'

export async function qrCommand(action: QrAction, code: string | null, boundary: string, signal: AbortSignal): Promise<QrResult> {
  if (signal.aborted || !boundary || (action !== 'qr.mine' && !qrCode(code))) return { kind: 'unavailable' }
  const page = { headers: { 'X-Page-Session': boundary }, signal, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' } as const
  try {
    const value = action === 'qr.mine'
      ? await send(getMyQr, page)
      : action === 'qr.resolve'
        ? await send(resolveQr, { body: { code }, ...page })
        : await send(connectByQr, { body: { code }, ...page })
    return { kind: 'data', value }
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { kind: 'signIn' }
    return { kind: 'unavailable' }
  }
}
