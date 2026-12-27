export const PHONE_NOT_SUPPORTED = 'Only US and Canada mobile numbers are supported for now.'

const OTHER_NANP = new Set([
  '242', '246', '264', '268', '284', '340', '345', '441', '473', '649', '658', '664', '670', '671', '684',
  '721', '758', '767', '784', '809', '829', '849', '868', '869', '876',
])
const NOT_MOBILE = new Set(['800', '833', '844', '855', '866', '877', '888', '900'])

export function formatPhone(phone: string | null): string | null {
  if (!phone) return null
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone)
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone
}

export function maskPhone(phone: string | null): string | null {
  if (!phone) return null
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone)
  return m ? `(${m[1]}) •••-${m[3]}` : phone
}

export function toNorthAmericanPhone(raw: string): string | null {
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, '')
  const national = digits.length === 10 && !trimmed.startsWith('+') ? digits : digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : null
  if (!national || !/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) return null
  const area = national.slice(0, 3)
  if (area.endsWith('11') || OTHER_NANP.has(area) || NOT_MOBILE.has(area)) return null
  return `+1${national}`
}
