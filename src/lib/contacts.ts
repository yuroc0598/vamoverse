export interface ContactRow { name: string; email: string | null; phone: string | null }

const EMAIL = /[^\s,;<>"]+@[^\s,;<>"]+\.[^\s,;<>"]+/
const PHONE = /\+?\(?\d[\d\s().-]{8,}\d/

export function validContactPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 || (digits.length === 11 && digits.startsWith('1'))
}

export function parseContacts(text: string): { rows: ContactRow[]; skipped: string[] } {
  const rows: ContactRow[] = []
  const skipped: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^name\b/i.test(line)) continue
    const email = line.match(EMAIL)?.[0] ?? null
    const found = line.replace(EMAIL, ' ').match(PHONE)?.[0]?.trim() ?? null
    const phone = found && validContactPhone(found) ? found : null
    const name = line.replace(EMAIL, ' ').replace(PHONE, ' ').split(/[,;\t]/).map((p) => p.replace(/["<>]/g, '').trim()).filter(Boolean).join(' ').trim()
    if (name && (email || phone)) rows.push({ name, email, phone })
    else skipped.push(line)
  }
  return { rows, skipped }
}
