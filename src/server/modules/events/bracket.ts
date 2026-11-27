export type Format = 'single_elimination' | 'round_robin'
export interface SetScore { a: number; b: number; tiebreak?: number | null }
export type Outcome = 'completed' | 'retired' | 'walkover' | 'default' | 'bye'

export const nextPowerOfTwo = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)))

export function seedOrder(size: number): number[] {
  let order = [1, 2]
  while (order.length < size) {
    const n = order.length * 2
    order = order.flatMap((s) => [s, n + 1 - s])
  }
  return order
}

export function firstRound<T>(entries: T[]): [T | null, T | null][] {
  const size = nextPowerOfTwo(entries.length)
  const slots = seedOrder(size).map((seed) => entries[seed - 1] ?? null)
  const pairs: [T | null, T | null][] = []
  for (let i = 0; i < slots.length; i += 2) pairs.push([slots[i], slots[i + 1]])
  return pairs
}

export function roundRobin<T>(entries: T[]): [T, T][][] {
  const list: (T | null)[] = entries.length % 2 ? [...entries, null] : [...entries]
  const n = list.length
  const rounds: [T, T][][] = []
  for (let r = 0; r < n - 1; r++) {
    const matches: [T, T][] = []
    for (let i = 0; i < n / 2; i++) {
      const a = list[i]
      const b = list[n - 1 - i]
      if (a !== null && b !== null) matches.push([a, b])
    }
    rounds.push(matches)
    list.splice(1, 0, list.pop()!)
  }
  return rounds
}

export function roundLabel(format: Format, round: number, totalRounds: number): string {
  if (format === 'round_robin') return `Round ${round}`
  const left = totalRounds - round
  if (left === 0) return 'Final'
  if (left === 1) return 'Semifinal'
  if (left === 2) return 'Quarterfinal'
  return `Round of ${2 ** (left + 1)}`
}

export function scoreLabel(outcome: Outcome | null, winner: 'a' | 'b' | null, sets: SetScore[] | null, matchTiebreak: { a: number; b: number } | null): string | null {
  if (!outcome) return null
  if (outcome === 'bye') return 'Bye'
  if (outcome === 'walkover') return 'W/O'
  if (outcome === 'default' && !sets?.length) return 'Def.'
  const flip = winner === 'b'
  const parts = (sets ?? []).map((s) => {
    const [w, l] = flip ? [s.b, s.a] : [s.a, s.b]
    return `${w}-${l}${s.tiebreak !== null && s.tiebreak !== undefined ? `(${s.tiebreak})` : ''}`
  })
  if (matchTiebreak) parts.push(`[${flip ? `${matchTiebreak.b}-${matchTiebreak.a}` : `${matchTiebreak.a}-${matchTiebreak.b}`}]`)
  const text = parts.join(' ')
  return outcome === 'retired' ? `${text} ret.` : outcome === 'default' ? `${text} def.` : text
}

export interface Played { a: string; b: string; winner: 'a' | 'b'; sets: SetScore[]; matchTiebreak: { a: number; b: number } | null }
export interface Standing { key: string; played: number; wins: number; losses: number; setsWon: number; setsLost: number; gamesWon: number; gamesLost: number; rank: number }

export function standings(keys: string[], played: Played[]): Standing[] {
  const s = new Map(keys.map((k) => [k, { key: k, played: 0, wins: 0, losses: 0, setsWon: 0, setsLost: 0, gamesWon: 0, gamesLost: 0, rank: 0 }]))
  for (const m of played) {
    const A = s.get(m.a)
    const B = s.get(m.b)
    if (!A || !B) continue
    A.played++; B.played++
    const winner = m.winner === 'a' ? A : B
    const loser = m.winner === 'a' ? B : A
    winner.wins++; loser.losses++
    for (const set of m.sets) {
      A.gamesWon += set.a; A.gamesLost += set.b; B.gamesWon += set.b; B.gamesLost += set.a
      if (set.a > set.b) { A.setsWon++; B.setsLost++ } else if (set.b > set.a) { B.setsWon++; A.setsLost++ }
    }
    if (m.matchTiebreak) {
      if (m.matchTiebreak.a > m.matchTiebreak.b) { A.setsWon++; B.setsLost++ } else { B.setsWon++; A.setsLost++ }
    }
  }
  const pct = (w: number, l: number) => (w + l ? w / (w + l) : 0)
  const beat = (x: string, y: string) => played.some((m) => (m.a === x && m.b === y && m.winner === 'a') || (m.a === y && m.b === x && m.winner === 'b'))
  const list = [...s.values()].sort((x, y) => {
    if (y.wins !== x.wins) return y.wins - x.wins
    const tied = [...s.values()].filter((z) => z.wins === x.wins)
    if (tied.length === 2) { if (beat(x.key, y.key)) return -1; if (beat(y.key, x.key)) return 1 }
    const sets = pct(y.setsWon, y.setsLost) - pct(x.setsWon, x.setsLost)
    if (sets) return sets
    return pct(y.gamesWon, y.gamesLost) - pct(x.gamesWon, x.gamesLost)
  })
  list.forEach((x, i) => { x.rank = i + 1 })
  return list
}
