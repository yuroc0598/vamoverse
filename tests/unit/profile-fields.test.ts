import { describe, expect, it } from 'vitest'
import { accountInput, cityNormalize, cityProblem, emailNormalize, emailProblem, legacyAccountTarget, nameNormalize, nameProblem, PROFILE_FIELD_COPY, usernameNormalize, usernameProblem } from '@/lib/profile-fields'
import { USERNAME_COPY } from '@/lib/format'

describe('name', () => {
  it('trims, requires text and caps at 80', () => {
    expect(nameNormalize('  Maya Chen ')).toBe('Maya Chen')
    expect(nameProblem('Maya')).toBeNull()
    expect(nameProblem('   ')).toBe(PROFILE_FIELD_COPY.nameNeeded)
    expect(nameProblem('')).toBe(PROFILE_FIELD_COPY.nameNeeded)
    expect(nameProblem('x'.repeat(80))).toBeNull()
    expect(nameProblem('x'.repeat(81))).toBe(PROFILE_FIELD_COPY.nameTooLong)
  })
  it('sends only displayName', () => expect(accountInput.name('  Maya  ')).toEqual({ displayName: 'Maya' }))
})

describe('username', () => {
  it('accepts 3 to 20 letters, numbers, dots and underscores, with or without the @', () => {
    for (const ok of ['abc', '@abc', 'Maya.Chen_1', 'a'.repeat(20), '  @maya  ']) expect(usernameProblem(ok), ok).toBeNull()
  })
  it('refuses empty, short, long and anything else, with the existing wording', () => {
    expect(usernameProblem('')).toBe(PROFILE_FIELD_COPY.usernameNeeded)
    expect(usernameProblem('@')).toBe(PROFILE_FIELD_COPY.usernameNeeded)
    for (const bad of ['ab', 'a'.repeat(21), 'a b', 'ma-ya', 'maya!', 'é​é​é']) expect(usernameProblem(bad), bad).toBe(USERNAME_COPY.invalid)
  })
  it('removes one leading @ and trims, and sends only username', () => {
    expect(usernameNormalize(' @maya ')).toBe('maya')
    expect(usernameNormalize('@@maya')).toBe('@maya')
    expect(accountInput.username(' @maya ')).toEqual({ username: 'maya' })
  })
})

describe('city', () => {
  it('is optional, trimmed, capped at 80, and blank sends null', () => {
    expect(cityProblem('')).toBeNull()
    expect(cityProblem('x'.repeat(80))).toBeNull()
    expect(cityProblem('x'.repeat(81))).toBe(PROFILE_FIELD_COPY.cityTooLong)
    expect(cityNormalize('  Fremont ')).toBe('Fremont')
    expect(accountInput.city(' Fremont ')).toEqual({ city: 'Fremont' })
    expect(accountInput.city('   ')).toEqual({ city: null })
  })
})

describe('email', () => {
  it('is optional: blank is valid and sends null, which removes it', () => {
    expect(emailProblem('')).toBeNull()
    expect(emailProblem('   ')).toBeNull()
    expect(accountInput.email('   ')).toEqual({ email: null })
  })
  it('accepts a normal address and trims it', () => {
    expect(emailProblem('maya@example.com')).toBeNull()
    expect(emailNormalize('  maya@example.com ')).toBe('maya@example.com')
    expect(accountInput.email(' maya@example.com ')).toEqual({ email: 'maya@example.com' })
  })
  it('refuses a missing @, a missing domain dot, spaces and over 200 characters', () => {
    for (const bad of ['maya', 'maya@', '@example.com', 'maya@example', 'ma ya@example.com', `${'a'.repeat(195)}@e.com`]) expect(emailProblem(bad), bad).toBe(PROFILE_FIELD_COPY.emailInvalid)
  })
})

describe('legacy account fragments', () => {
  it('map the four old anchors to their new pages and leave everything else on the password page', () => {
    expect(legacyAccountTarget('#notifications')).toBe('/settings/notifications')
    expect(legacyAccountTarget('#account')).toBe('/settings/profile')
    expect(legacyAccountTarget('#profile')).toBe('/settings/profile/player')
    expect(legacyAccountTarget('#delete')).toBe('/settings/delete')
    expect(legacyAccountTarget('delete')).toBe('/settings/delete')
  })

  it('never chains fragments: a doubled hash from the old Settings sequence goes to its last real destination, once, with no fragment left', () => {
    expect(legacyAccountTarget('#password#notifications')).toBe('/settings/notifications')
    expect(legacyAccountTarget('#account#notifications')).toBe('/settings/notifications')
    expect(legacyAccountTarget('#notifications#account')).toBe('/settings/profile')
    expect(legacyAccountTarget('#profile#profile')).toBe('/settings/profile/player')
    expect(legacyAccountTarget('#account#password')).toBe('/settings/password')
    expect(legacyAccountTarget('#password')).toBe('/settings/password')
    expect(legacyAccountTarget('#notifications#unknown')).toBeNull()
    expect(legacyAccountTarget('##notifications')).toBe('/settings/notifications')
    for (const hash of ['#password#notifications', '#account#notifications', '#profile', '#account', '#delete', '#notifications']) expect(legacyAccountTarget(hash)).not.toContain('#')
    for (const other of ['', '#', '#unknown', '#__proto__', '#constructor', '#toString', '#hasOwnProperty', '#Delete', '#delete ']) expect(legacyAccountTarget(other), other).toBeNull()
  })
})
