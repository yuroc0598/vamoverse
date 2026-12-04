import { formatMoney } from '@/lib/format'
import { maybeOne, type Db } from '../../db'
import { postUpdate, UPDATE_VALUE_MAX } from './updates'

const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/g
const first = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] ?? ''

function usable(value: string | null | undefined): string {
  return (value ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, UPDATE_VALUE_MAX).trim()
}

export interface RegistrationReminderLine { providerId: string; payerUserId: string; registrationId: string; reminderId: string; title: string; amountCents: number }

export async function postRegistrationReminderLine(t: Db, line: RegistrationReminderLine): Promise<void> {
  const names = await maybeOne<{ payer: string | null; coach: string | null }>(t,
    `SELECT (SELECT display_name FROM users WHERE id = $2) AS payer, (SELECT u.display_name FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1) AS coach`,
    [line.providerId, line.payerUserId])
  const params = { family: usable(first(names?.payer)), item: usable(line.title), coach: usable(first(names?.coach)), amount: usable(formatMoney(line.amountCents)) }
  if (Object.values(params).some((value) => !value)) return
  await t.query('SAVEPOINT registration_reminder_line')
  try {
    await postUpdate(t, {
      kind: 'payment_remind', eventKey: `payment_remind:${line.registrationId}:${line.reminderId}`, actor: 'coach',
      target: { direct: { providerId: line.providerId, familyUserId: line.payerUserId } }, params,
      subject: { type: 'registration', id: line.registrationId },
    })
    await t.query('RELEASE SAVEPOINT registration_reminder_line')
  } catch {
    await t.query('ROLLBACK TO SAVEPOINT registration_reminder_line')
    await t.query('RELEASE SAVEPOINT registration_reminder_line')
  }
}
