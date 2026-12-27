export type RosterMoneyButton = 'gotIt' | 'markPaid' | null

export interface RosterMoneyRow {
  reported: boolean
  paid: string | null
  canMarkPaid: boolean
  hasQuestion: boolean
}

export function rosterMoneyButton(row: RosterMoneyRow): RosterMoneyButton {
  if (row.reported) return 'gotIt'
  return row.paid === 'not_paid' && row.canMarkPaid && row.hasQuestion ? 'markPaid' : null
}
