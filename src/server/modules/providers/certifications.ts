import { z } from 'zod'
import { CERTIFICATION_COPY } from '@/lib/format'
import { formatDateTime, todayIn, zonedToUtc } from '@/lib/time'
import type { Db } from '../../db'
import { fail } from '../../errors'
import { newId } from '../../ids'
import { isoDate, optionalText } from '../../schemas'
import { enqueue } from '../notifications/outbox'

export const MAX_CERTIFICATIONS = 20
const REMINDER_DAYS = 30

export interface Certification {
  id: string
  name: string
  level: string | null
  yearEarned: number
  expiresOn: string | null
  proofUrl: string | null
  expired: boolean
}

export type PublicCertification = Omit<Certification, 'id' | 'expired'>

const COLUMNS = `c.id, c.name, c.level, c.year_earned AS "yearEarned", c.expires_on AS "expiresOn", c.proof_url AS "proofUrl",
  (c.expires_on IS NOT NULL AND c.expires_on < (now() AT TIME ZONE pr.timezone)::date) AS expired`

export const certificationInput = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'Enter the certification name').max(80),
  level: optionalText(80),
  yearEarned: z.number().int().min(1950, 'Enter the year you earned it').refine((y) => y <= new Date().getUTCFullYear() + 1, 'That year is in the future'),
  expiresOn: isoDate.nullish().transform((v) => v ?? null),
  proofUrl: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.url({ protocol: /^https$/, error: 'Use an https:// link' }).max(500).nullish().transform((v) => v || null)),
}).refine((c) => !c.expiresOn || Number(c.expiresOn.slice(0, 4)) >= c.yearEarned, { message: 'The expiry date is before the year earned', path: ['expiresOn'] })

export async function listCertifications(db: Db, providerId: string): Promise<Certification[]> {
  return db.query<Certification>(
    `SELECT ${COLUMNS} FROM provider_certifications c JOIN providers pr ON pr.id = c.provider_id
     WHERE c.provider_id = $1 ORDER BY c.year_earned DESC, c.created_at DESC`, [providerId])
}

export async function listPublicCertifications(db: Db, providerId: string): Promise<PublicCertification[]> {
  return (await listCertifications(db, providerId))
    .filter((c) => !c.expired)
    .map(({ name, level, yearEarned, expiresOn, proofUrl }) => ({ name, level, yearEarned, expiresOn, proofUrl }))
}

export async function saveCertification(db: Db, providerId: string, input: z.output<typeof certificationInput>): Promise<Certification> {
  const values = [input.name, input.level, input.yearEarned, input.expiresOn, input.proofUrl]
  let id = input.id
  if (id) {
    const rows = await db.query(
      `UPDATE provider_certifications SET name = $3, level = $4, year_earned = $5, expires_on = $6, proof_url = $7, updated_at = now()
       WHERE id = $1 AND provider_id = $2 RETURNING id`, [id, providerId, ...values])
    if (!rows.length) throw fail.notFound('Certification')
  } else {
    await db.query(`SELECT 1 FROM providers WHERE id = $1 FOR UPDATE`, [providerId])
    const [{ n }] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM provider_certifications WHERE provider_id = $1`, [providerId])
    if (n >= MAX_CERTIFICATIONS) throw fail.conflict(`You can list up to ${MAX_CERTIFICATIONS} certifications.`)
    id = newId('cer')
    await db.query(
      `INSERT INTO provider_certifications (id, provider_id, name, level, year_earned, expires_on, proof_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`, [id, providerId, ...values])
  }
  return (await listCertifications(db, providerId)).find((c) => c.id === id)!
}

export async function deleteCertification(db: Db, providerId: string, id: string): Promise<void> {
  const rows = await db.query(`DELETE FROM provider_certifications WHERE id = $1 AND provider_id = $2 RETURNING id`, [id, providerId])
  if (!rows.length) throw fail.notFound('Certification')
}

export async function enqueueCertificationReminders(db: Db): Promise<number> {
  const due = await db.query<{ id: string; userId: string; name: string; expiresOn: string; timezone: string }>(
    `SELECT c.id, pr.user_id AS "userId", c.name, c.expires_on AS "expiresOn", pr.timezone
     FROM provider_certifications c JOIN providers pr ON pr.id = c.provider_id
     WHERE c.expires_on IS NOT NULL
       AND c.expires_on >= (now() AT TIME ZONE pr.timezone)::date
       AND c.expires_on <= (now() AT TIME ZONE pr.timezone)::date + $1::int`, [REMINDER_DAYS])
  for (const c of due) {
    const days = Math.round((Date.parse(`${c.expiresOn}T00:00:00Z`) - Date.parse(`${todayIn(c.timezone)}T00:00:00Z`)) / 86_400_000)
    await enqueue(db, {
      userId: c.userId,
      kind: 'certification.expiring',
      title: CERTIFICATION_COPY.reminderTitle,
      body: `${c.name} expires ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`} (${formatDateTime(zonedToUtc(c.expiresOn, '12:00', c.timezone), c.timezone, { hour: undefined, minute: undefined })}). Update it in Settings once you've renewed.`,
      link: '/settings/business',
      dedupeKey: `cert:${c.id}:${c.expiresOn}`,
    })
  }
  return due.length
}
