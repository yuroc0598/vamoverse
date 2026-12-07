const digitsOf = (text: string): string => text.replace(/\D/g, '')

export function formatPhoneInput(raw: string, caret: number = raw.length): { value: string; caret: number } {
  const all = digitsOf(raw)
  const country = all.length === 11 && all[0] === '1'
  const tolerated = /^[\d+ ().-]*$/.test(raw) && (!raw.trim().startsWith('+') || country) && all.length <= (country ? 11 : 10)
  if (!tolerated) return { value: raw, caret }
  const national = country ? all.slice(1) : all
  const before = Math.max(0, digitsOf(raw.slice(0, caret)).length - (country ? 1 : 0))
  const value = national.length <= 3 ? national : national.length <= 6 ? `(${national.slice(0, 3)}) ${national.slice(3)}` : `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`
  let position = 0
  let seen = 0
  while (position < value.length && seen < before) {
    if (/\d/.test(value[position++])) seen += 1
  }
  return { value, caret: position }
}

export function nationalDigits(display: string): string {
  const all = digitsOf(display)
  return all.length === 11 && all[0] === '1' ? all.slice(1) : all
}

export function phoneForServer(display: string): string {
  const national = nationalDigits(display)
  return national.length === 10 ? `+1${national}` : display.trim()
}
