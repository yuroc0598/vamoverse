import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { secret } from '../../config'

const PREFIX = 'q1_'
const USER_ID = /^usr_[a-f0-9]{32}$/
const CODE = /^q1_[A-Za-z0-9_-]{86}$/
const NONCE_LENGTH = 12
const TAG_LENGTH = 16
const context = Buffer.from('vamo-adult-qr-v1')

function key() {
  return Buffer.from(hkdfSync('sha256', secret('LINK_SECRET'), '', context, 32))
}

export function sealAdultQr(userId: string): string | null {
  if (!USER_ID.test(userId)) return null
  const nonce = randomBytes(NONCE_LENGTH)
  const cipher = createCipheriv('aes-256-gcm', key(), nonce, { authTagLength: TAG_LENGTH })
  cipher.setAAD(context)
  const encrypted = Buffer.concat([cipher.update(userId, 'ascii'), cipher.final()])
  return PREFIX + Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString('base64url')
}

export function openAdultQr(code: unknown): string | null {
  if (typeof code !== 'string' || code.length !== 89 || !CODE.test(code)) return null
  const encoded = code.slice(PREFIX.length)
  const bytes = Buffer.from(encoded, 'base64url')
  if (bytes.toString('base64url') !== encoded) return null
  const decipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, NONCE_LENGTH), { authTagLength: TAG_LENGTH })
  decipher.setAAD(context)
  decipher.setAuthTag(bytes.subarray(-TAG_LENGTH))
  try {
    const plain = Buffer.concat([decipher.update(bytes.subarray(NONCE_LENGTH, -TAG_LENGTH)), decipher.final()]).toString('utf8')
    return USER_ID.test(plain) ? plain : null
  } catch {
    return null
  }
}
