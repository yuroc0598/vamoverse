import { USERNAME_COPY } from '@/lib/format'

export const PROFILE_FIELD_COPY = {
  nameNeeded: 'Type your name.',
  nameTooLong: 'Use 80 characters or fewer.',
  cityTooLong: 'Use 80 characters or fewer.',
  emailInvalid: 'Enter a valid email.',
  usernameNeeded: 'Choose a username.',
  failed: 'Couldn’t save. Your last saved value is back.',
  unconfirmed: 'Couldn’t confirm the change.',
  checkAgain: 'Check again',
  session: 'Your session changed. Reload this page to keep editing.',
} as const

const NAME_MAX = 80
const EMAIL_MAX = 200
const CITY_MAX = 80
const USERNAME_PATTERN = /^[A-Za-z0-9._]{3,20}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const nameNormalize = (text: string): string => text.trim()
export const aboutNormalize = (text: string): string => text.trim()
export const usernameNormalize = (text: string): string => text.trim().replace(/^@/, '')
export const emailNormalize = (text: string): string => text.trim()
export const cityNormalize = (text: string): string => text.trim()

export function nameProblem(text: string): string | null {
  const name = nameNormalize(text)
  if (!name) return PROFILE_FIELD_COPY.nameNeeded
  return name.length > NAME_MAX ? PROFILE_FIELD_COPY.nameTooLong : null
}

export function usernameProblem(text: string): string | null {
  const username = usernameNormalize(text)
  if (!username) return PROFILE_FIELD_COPY.usernameNeeded
  return USERNAME_PATTERN.test(username) ? null : USERNAME_COPY.invalid
}

export function cityProblem(text: string): string | null {
  return cityNormalize(text).length > CITY_MAX ? PROFILE_FIELD_COPY.cityTooLong : null
}

export function emailProblem(text: string): string | null {
  const email = emailNormalize(text)
  if (!email) return null
  return email.length <= EMAIL_MAX && EMAIL_PATTERN.test(email) ? null : PROFILE_FIELD_COPY.emailInvalid
}

export const accountInput = {
  name: (text: string) => ({ displayName: nameNormalize(text) }),
  username: (text: string) => ({ username: usernameNormalize(text) }),
  about: (text: string) => ({ aboutMe: aboutNormalize(text) || null }),
  city: (text: string) => ({ city: cityNormalize(text) || null }),
  email: (text: string) => ({ email: emailNormalize(text) || null }),
} as const

export type ProfileFieldKey = keyof typeof accountInput

export interface ProfileField {
  normalize: (text: string) => string
  validate: (text: string) => string | null
  toInput: (text: string) => Record<string, unknown>
  read: (account: Record<string, unknown>) => string
}

export const PROFILE_FIELDS: Record<ProfileFieldKey, ProfileField> = {
  name: { normalize: nameNormalize, validate: nameProblem, toInput: accountInput.name, read: (a) => String(a.displayName ?? '') },
  username: { normalize: usernameNormalize, validate: usernameProblem, toInput: accountInput.username, read: (a) => String(a.username ?? '') },
  about: { normalize: aboutNormalize, validate: () => null, toInput: accountInput.about, read: (a) => String(a.aboutMe ?? '') },
  city: { normalize: cityNormalize, validate: cityProblem, toInput: accountInput.city, read: (a) => String(a.city ?? '') },
  email: { normalize: emailNormalize, validate: emailProblem, toInput: accountInput.email, read: (a) => String(a.email ?? '') },
}

const LEGACY_ACCOUNT_TARGETS: Record<string, string> = {
  profile: '/settings/profile/player',
  account: '/settings/profile',
  notifications: '/settings/notifications',
  delete: '/settings/delete',
  password: '/settings/password',
}

export function legacyAccountTarget(hash: string): string | null {
  const key = hash.split('#').filter(Boolean).pop() ?? ''
  return Object.hasOwn(LEGACY_ACCOUNT_TARGETS, key) ? LEGACY_ACCOUNT_TARGETS[key] : null
}
