import { CONNECTOR_COPY as C } from './format'

export const levelOf = (scopes: string[]): 'write' | 'read' => (scopes.includes('write') ? 'write' : 'read')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const dayLabel = (d: Date): string => `${MONTHS[d.getMonth()]} ${d.getDate()}`

const timeLabel = (d: Date): string => {
  const h = d.getHours() % 12 || 12
  return `${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

export const lastUsedLabel = (at: string | Date | null): string => {
  if (!at) return C.lastUsedNever
  const d = new Date(at)
  const now = new Date()
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const rel = day === today ? 'Today' : day === today - 86_400_000 ? 'Yesterday' : dayLabel(d)
  return `Last used ${rel}, ${timeLabel(d)}`
}

export const agentName = (key: string, name: string): string => (key === 'other' ? C.otherAssistant : name)
