import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

const FETCH_TIMEOUT_MS = 10_000
const MAX_BODY_BYTES = 256 * 1024

export function isPublicIp(ip: string): boolean {
  const family = net.isIP(ip)
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 10) return false
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && b === 168) return false
    if (a === 127) return false
    if (a === 169 && b === 254) return false
    if (a === 0) return false
    if (a >= 224) return false
    return true
  }
  if (family === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1' || lower === '::') return false
    if (lower.startsWith('fc') || lower.startsWith('fd')) return false
    if (lower.startsWith('fe80') || lower.startsWith('fe90') || lower.startsWith('fea') || lower.startsWith('feb')) return false
    if (lower.startsWith('ff')) return false
    if (lower === '::ffff:127.0.0.1') return false
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped && !isPublicIp(mapped[1])) return false
    return true
  }
  return false
}

export function isLoopbackHost(host: string): boolean {
  const clean = host.toLowerCase().replace(/^\[(.*)\]$/, '$1')
  if (clean === 'localhost') return true
  if (net.isIP(clean)) {
    if (net.isIP(clean) === 4) return clean.split('.')[0] === '127' || clean === '0.0.0.0'
    return clean === '::1' || clean === '::'
  }
  return false
}

export interface CimdTransportDeps {
  lookup?: (host: string) => Promise<string>
  connect?: (url: URL, ip: string, init?: RequestInit) => Promise<Response>
}

const defaultLookup = async (host: string): Promise<string> => {
  const { address } = await dns.promises.lookup(host)
  return address
}

function statusText(status: number): string {
  return http.STATUS_CODES[status] ?? ''
}

function pinnedRequest(url: URL, ip: string, init?: RequestInit): Promise<Response> {
  const useTls = url.protocol === 'https:'
  const port = url.port ? Number(url.port) : useTls ? 443 : 80
  const path = `${url.pathname}${url.search}`
  const headers: Record<string, string> = { host: url.host, 'user-agent': 'VamoverseOAuth/1.0', accept: 'application/json' }
  if (init?.headers) {
    for (const [key, value] of new Headers(init.headers).entries()) headers[key.toLowerCase()] = value
  }
  return new Promise((resolve, reject) => {
    const onResponse = (res: http.IncomingMessage) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) {
        res.resume()
        reject(new Error(`refused redirect (${res.statusCode}) while fetching client metadata`))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          res.destroy()
          reject(new Error('client metadata response too large'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        const body = Buffer.concat(chunks)
        const responseHeaders = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) value.forEach((v) => responseHeaders.append(key, v))
          else if (value !== undefined) responseHeaders.set(key, String(value))
        }
        resolve(new Response(body, { status: res.statusCode ?? 500, statusText: statusText(res.statusCode ?? 500), headers: responseHeaders }))
      })
      res.on('error', reject)
    }
    const requestOptions = {
      host: ip,
      port,
      path,
      method: init?.method ?? 'GET',
      headers,
      servername: useTls ? url.hostname : undefined,
      timeout: FETCH_TIMEOUT_MS,
    }
    const req = (useTls ? https : http).get(requestOptions, onResponse)
    req.on('timeout', () => req.destroy(new Error('timed out fetching client metadata')))
    req.on('error', reject)
    req.end()
  })
}

export function createCimdTransport(deps: CimdTransportDeps = {}) {
  const lookup = deps.lookup ?? defaultLookup
  const connect = deps.connect ?? pinnedRequest
  return async function fetchClientMetadataResource(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = input instanceof URL ? new URL(input.toString()) : new URL(typeof input === 'string' ? input : input.url)
    if (url.username || url.password || url.hash) throw new Error('refused client metadata URL with credentials or fragment')
    if (url.protocol === 'https:') {
      // ok
    } else if (url.protocol === 'http:' && isLoopbackHost(url.hostname)) {
      // Local development only: plain HTTP on loopback.
    } else {
      throw new Error('refused non-https client metadata URL')
    }
    if (isLoopbackHost(url.hostname)) {
      // Local development only: loopback connects directly, no DNS pinning needed.
      return connect(url, url.hostname, init)
    }
    if (net.isIP(url.hostname)) throw new Error('refused literal-IP client metadata URL')
    const ip = await lookup(url.hostname)
    if (!isPublicIp(ip)) throw new Error('refused client metadata host resolving to a non-public address')
    return connect(url, ip, init)
  }
}

export function isMetadataDocumentUrlAllowed(clientIdUrl: string): boolean {
  let url: URL
  try {
    url = new URL(clientIdUrl)
  } catch {
    return false
  }
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && isLoopbackHost(url.hostname)
}
