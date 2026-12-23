import QRCode from 'qrcode'

const LEVEL = 'M' as const

export function canDrawQr(text: string): boolean {
  try {
    QRCode.create(text, { errorCorrectionLevel: LEVEL })
    return true
  } catch {
    return false
  }
}

export async function qrSvg(text: string | null | undefined): Promise<string | null> {
  if (!text || !canDrawQr(text)) return null
  try {
    return await QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: LEVEL, color: { dark: '#111827', light: '#ffffff' } })
  } catch {
    return null
  }
}
