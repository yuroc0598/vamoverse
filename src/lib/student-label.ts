export interface StudentLike { playerId: string; playerName: string; junior: boolean; age: number | null; contactName: string }

const label = (c: StudentLike) => (c.junior ? [c.playerName, c.age !== null ? String(c.age) : null, c.contactName] : [c.playerName]).filter(Boolean).join(' · ')

export const studentOptions = (clients: StudentLike[]) => clients.map((c) => ({ id: c.playerId, name: label(c), playerName: c.playerName, junior: c.junior, contactName: c.contactName }))

export const knownKeeps = (status: string) => !['confirmed', 'held', 'attended', 'invited', 'offered'].includes(status)
