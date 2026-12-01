import { z } from 'zod'
import { isValidTimeZone } from '@/lib/time'

export const personName = z.string().trim().min(1, 'Required').max(80)
export const isoDate = z.iso.date()
export const wallTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')

const MAX_SESSION_PRICE_CENTS = 100_000
const MAX_PRICE_CENTS = 1_000_000

const priceUpTo = (maxCents: number, unit: string) => z.number().int().min(0).refine((v) => v <= maxCents, {
  message: `That price looks too high. The most is $${(maxCents / 100).toLocaleString('en-US')}${unit}.`,
  params: { reason: 'price_too_high', maxCents },
})
export const sessionPrice = priceUpTo(MAX_SESSION_PRICE_CENTS, ' per session')
export const price = priceUpTo(MAX_PRICE_CENTS, '')
export const positivePrice = price.min(100, 'Minimum is $1')
export const timeZone = z.string().refine(isValidTimeZone, 'Unknown time zone')
export const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null)

const rating = (name: string, min: number, max: number, step?: number) => z.preprocess(
  (value) => {
    if (typeof value !== 'string') return value
    const text = value.trim().replace(',', '.')
    return text === '' ? null : Number(text)
  },
  (step ? z.number({ error: 'Ratings must be numbers, like 3.5.' }).multipleOf(step, `${name} goes in steps of ${step}.`) : z.number({ error: 'Ratings must be numbers, like 3.5.' }))
    .min(min, `${name} is between ${min} and ${max}.`).max(max, `${name} is between ${min} and ${max}.`).nullish(),
)

export const ratings = {
  utrSingles: rating('UTR', 1, 16.5),
  utrDoubles: rating('UTR', 1, 16.5),
  ntrp: rating('NTRP', 1, 7, 0.5),
  wtn: rating('WTN', 1, 40),
}

export const gender = z.enum(['male', 'female', 'nonbinary']).nullish()
export const profileSlug = z.string().min(1).max(40)

type WithoutDefault<T> = T extends z.ZodDefault<infer I> ? I : T

export function updateShape<S extends z.ZodRawShape>(shape: S): { [K in keyof S]: z.ZodOptional<WithoutDefault<S[K]>> } {
  return Object.fromEntries(Object.entries(shape).map(([key, field]) => [key, z.optional(field instanceof z.ZodDefault ? field.unwrap() as z.ZodType : field)])) as never
}
