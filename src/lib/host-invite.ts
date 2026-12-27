import { ApiError } from '@/lib/api'

export const HOST_INVITE_PERM_LINES: { key: string; line: string }[] = [
  { key: 'canViewSignups', line: "See who's signed up." },
  { key: 'canEditEvent', line: 'Edit the event.' },
  { key: 'canEditWaiver', line: 'Edit the waiver.' },
  { key: 'canPublish', line: 'Publish the event.' },
  { key: 'canCancel', line: 'Cancel the event or its days.' },
  { key: 'canDelete', line: 'Delete the event.' },
  { key: 'canManageHosts', line: 'Invite and remove co-hosts.' },
  { key: 'canManageMoney', line: 'Manage money.' },
  { key: 'canMove', line: 'Move days.' },
  { key: 'canWithdraw', line: 'Withdraw players.' },
  { key: 'canAttendance', line: 'Take attendance.' },
  { key: 'canMessage', line: 'Message the group.' },
  { key: 'canExport', line: 'Export sign-ups.' },
  { key: 'canRunDraw', line: 'Run the draw.' },
  { key: 'canScore', line: 'Enter scores.' },
]

export function hostInvitePermLines(permissions: Record<string, boolean> | null | undefined): string[] {
  if (!permissions) return []
  return HOST_INVITE_PERM_LINES.filter((entry) => permissions[entry.key]).map((entry) => entry.line)
}

export const HOST_INVITE_CLOSED = "This invitation isn't open any more."

export type HostInviteAnswerEnd =
  | { terminal: true; text: string }
  | { terminal: false }

export function hostInviteAnswerEnd(error: unknown): HostInviteAnswerEnd {
  if (error instanceof ApiError && (error.status === 404 || error.code === 'not_found')) {
    return { terminal: true, text: HOST_INVITE_CLOSED }
  }
  if (error instanceof ApiError && error.reason === 'not_a_coach') {
    return { terminal: true, text: error.message }
  }
  return { terminal: false }
}
