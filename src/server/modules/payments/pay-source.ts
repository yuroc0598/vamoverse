import type { Db } from '../../db'
import { maybeOne } from '../../db'
import { fail } from '../../errors'

export interface PayMethodSource {
  userId: string
  name: string
  venmoHandle: string | null
  venmoQr: string | null
  zelleQr: string | null
  zelleContact: string | null
  takesCash: boolean
  chargesEnabled: boolean
  hasAccount: boolean
  paySetUp: boolean
}

export async function loadPayMethodSource(db: Db, providerId: string): Promise<PayMethodSource> {
  const row = await maybeOne<PayMethodSource>(db,
    `SELECT u.id AS "userId", u.display_name AS name, pr.venmo_handle AS "venmoHandle", pr.venmo_qr AS "venmoQr", pr.zelle_qr AS "zelleQr", pr.zelle_contact AS "zelleContact",
       pr.takes_cash AS "takesCash", pr.charges_enabled AS "chargesEnabled", pr.stripe_account_id IS NOT NULL AS "hasAccount", pr.pay_setup_at IS NOT NULL AS "paySetUp"
     FROM providers pr JOIN users u ON u.id = pr.user_id WHERE pr.id = $1`, [providerId])
  if (!row) throw fail.notFound('Coach')
  return row
}
