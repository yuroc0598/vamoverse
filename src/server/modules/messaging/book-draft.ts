import { maybeOne, type Db } from '../../db'
import { businessNow } from '../../business-clock'
import type { Actor } from '../users/accounts'
import { addDays, todayIn, weekdayOf, zonedParts } from '@/lib/time'
import { bookThemIn, requireCoachThread } from './messages'

interface BookDraft { players: { playerId: string; name: string }[]; date: string | null; startTime: string | null }

const WEEKDAYS: [RegExp, number][] = [
  [/^sun(day)?$/, 0], [/^mon(day)?$/, 1], [/^tue(s|sday)?$/, 2], [/^wed(s|nesday)?$/, 3],
  [/^thu(r|rs|rsday)?$/, 4], [/^fri(day)?$/, 5], [/^sat(urday)?$/, 6],
]
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const DAY_WORD = /\b(today|tonight|tomorrow|tmrw|sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)\b/i
const MONTH_DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})\b/i
const SLASH_DATE = /\b(\d{1,2})\/(\d{1,2})\b/
const TIME = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?\b/gi

function nextDate(today: string, month: number, day: number): string {
  const [y] = today.split('-').map(Number)
  const pick = (year: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return pick(y) >= today ? pick(y) : pick(y + 1)
}

function findDay(text: string, today: string): { date: string; end: number } | null {
  const md = MONTH_DATE.exec(text)
  if (md) return { date: nextDate(today, MONTHS.indexOf(md[1].toLowerCase()) + 1, Number(md[2])), end: md.index + md[0].length }
  const sd = SLASH_DATE.exec(text)
  if (sd && Number(sd[1]) <= 12 && Number(sd[2]) <= 31) return { date: nextDate(today, Number(sd[1]), Number(sd[2])), end: sd.index + sd[0].length }
  const word = DAY_WORD.exec(text)
  if (!word) return null
  const w = word[1].toLowerCase()
  const end = word.index + word[0].length
  if (w === 'today' || w === 'tonight') return { date: today, end }
  if (w === 'tomorrow' || w === 'tmrw') return { date: addDays(today, 1), end }
  const target = WEEKDAYS.find(([re]) => re.test(w))![1]
  const ahead = (target - weekdayOf(today) + 7) % 7 || 7
  return { date: addDays(today, ahead), end }
}

const LATER = /\b(tonight|evening|after school|afternoon)\b/i
const EARLY = /\bmorning\b/i
const GAP = /^[\s,]*((morning|afternoon|evening|night|tonight|after school)[\s,]*)?$/i

function findTime(text: string, from: number): string | null {
  TIME.lastIndex = 0
  for (let m = TIME.exec(text); m; m = TIME.exec(text)) {
    const [whole, h, min, ampm] = m
    const hour = Number(h)
    const afterAt = /^at\s/i.test(whole)
    const nearDay = m.index >= from && GAP.test(text.slice(from, m.index))
    if (hour < 1 || hour > 12 || (!afterAt && !nearDay)) continue
    if (min && Number(min) > 59) continue
    const pm = ampm ? ampm.toLowerCase().startsWith('p') : LATER.test(text) ? true : EARLY.test(text) ? false : hour <= 6 || hour === 12
    const h24 = pm ? (hour % 12) + 12 : hour % 12
    return `${String(h24).padStart(2, '0')}:${min ?? '00'}`
  }
  return null
}

export function parseDayTime(text: string, today: string): { date: string; startTime: string | null } | null {
  const day = findDay(text, today)
  if (!day) return null
  return { date: day.date, startTime: findTime(text, day.end) }
}

export async function bookDraft(db: Db, actor: Actor, threadId: string): Promise<BookDraft> {
  const convo = await requireCoachThread(db, actor, threadId)
  const tz = (await maybeOne<{ timezone: string }>(db, `SELECT timezone FROM providers WHERE id = $1`, [convo.providerId]))!.timezone
  const players = (await bookThemIn(db, convo))?.players ?? []
  const recent = await db.query<{ body: string; createdAt: Date }>(
    `SELECT body, created_at AS "createdAt" FROM messages WHERE conversation_id = $1 AND kind = 'text' ORDER BY created_at DESC LIMIT 20`, [threadId])
  for (const m of recent) {
    const found = parseDayTime(m.body, zonedParts(new Date(m.createdAt), tz).date)
    if (found && found.date >= todayIn(tz, businessNow())) return { players, ...found }
  }
  return { players, date: null, startTime: null }
}
