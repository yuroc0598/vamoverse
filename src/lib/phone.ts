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
