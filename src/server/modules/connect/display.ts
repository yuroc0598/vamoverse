import { familyForRedirectUri } from './preapprovals'

const hostOf = (uri: string): string | null => {
  try {
    return new URL(uri).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Consent/Connected display rule: the self-given name shows only when every
 *  registered redirect host maps to one verified family; otherwise the app is
 *  shown by its redirect host(s) with the unverified label. */
export function clientDisplayFor(clientName: string, redirectUris: string[]): { name: string; verified: boolean; hosts: string[] } {
  const hosts = [...new Set(redirectUris.map(hostOf).filter((h): h is string => Boolean(h)))]
  const families = new Set(redirectUris.map(familyForRedirectUri))
  const verified = hosts.length > 0 && families.size === 1 && !families.has(null) && !families.has('other')
  return { name: verified ? clientName : hosts.join(', ') || clientName, verified, hosts }
}
