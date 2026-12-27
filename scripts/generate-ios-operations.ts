import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

type Schema = {
  $ref?: string
  type?: string
  format?: string
  const?: unknown
  enum?: unknown[]
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  allOf?: Schema[]
  anyOf?: Schema[]
  oneOf?: Schema[]
}
type OpenApiParam = { name: string; in: string; required?: boolean }
type OpenApiOp = {
  operationId?: string
  parameters?: OpenApiParam[]
  requestBody?: { content?: Record<string, { schema?: Schema }> }
  responses?: Record<string, { content?: Record<string, { schema?: Schema }> }>
}
type Field = { name: string; in: 'path' | 'query' | 'header' | 'body'; required: boolean }
type Entry = { name: string; fields: Field[]; sample: unknown; openPaths: string[] }

const root = resolve(arg('--root', process.cwd()))
function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name)
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback
}
const check = process.argv.includes('--check')
const python = process.env.PYTHON || resolve(root, 'backend/.venv/bin/python')
const backendDir = resolve(root, 'backend')
const swiftPath = resolve(root, arg('--swift-out', 'ios-native/VamoKit/Sources/VamoKit/Operations.generated.swift'))
const manifestPath = resolve(root, arg('--manifest-out', 'ios-native/VamoKit/Tests/VamoKitTests/V1/v1-operations.json'))

const raw = execFileSync(python, ['-m', 'app.openapi'], { cwd: backendDir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const spec = JSON.parse(raw)
const defs: Record<string, Schema> = spec.components?.schemas ?? {}

function deref(schema: Schema | undefined): Schema {
  if (schema?.$ref) {
    const name = String(schema.$ref).split('/').pop() as string
    if (!defs[name]) throw new Error(`unknown ref ${schema.$ref}`)
    return deref(defs[name])
  }
  return schema ?? {}
}

function branches(schema: Schema): Schema[] {
  const r = deref(schema)
  return r.anyOf ?? r.oneOf ?? [r]
}

function objectProps(schema: Schema): { props: Record<string, Schema>; required: string[] } {
  const props: Record<string, Schema> = {}
  const required: string[] = []
  const all = [...(deref(schema).allOf ?? []), schema]
  for (const part of all) {
    for (const branch of branches(part)) {
      const b = deref(branch)
      if (b.type === 'object' || b.properties) {
        Object.assign(props, b.properties ?? {})
        required.push(...(b.required ?? []))
      }
    }
  }
  return { props, required: [...new Set(required)] }
}

function sample(schema: Schema, name = '', path = '', open: string[] = []): unknown {
  const r = deref(schema)
  if (r.const !== undefined) return r.const
  if (Array.isArray(r.enum) && r.enum.length > 0) return r.enum[0]
  const options = branches(schema).filter((b) => deref(b).type !== 'null')
  if (options.length === 0) return null
  const p = deref(options[0])
  if (p.type === 'array' || p.items) return [sample(p.items ?? {}, name, path, open)]
  if (p.type === 'object' || p.properties || p.allOf) {
    const { props } = objectProps(p)
    if (Object.keys(props).length === 0) {
      if (path) open.push(path)
      return {}
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(props)) out[k] = sample(v, k, path ? `${path}.${k}` : k, open)
    return out
  }
  if (p.type === 'integer') return 1
  if (p.type === 'number') return 1
  if (p.type === 'boolean') return true
  if (p.format === 'date-time' || /(At|Time)$/.test(name) || name === 'at' || name === 'asOf') return '2026-12-01T00:25:00.000Z'
  if (p.format === 'date' || /(Date|Day)$/.test(name)) return '2026-12-01'
  if (p.format === 'uuid') return '00000000-0000-4000-8000-000000000000'
  if (p.format === 'uri' || p.format === 'url' || /(^url|Url|URL|Href|href)$/.test(name)) return 'https://example.invalid/x'
  if (p.format === 'email') return 'a@example.invalid'
  return ''
}

function response200(op: OpenApiOp): Schema | undefined {
  const responses = op.responses ?? {}
  for (const code of ['200', '201']) {
    const content = responses[code]?.content?.['application/json']?.schema
    if (content) return deref(content)
  }
  return undefined
}

const swiftId = /^[A-Za-z_][A-Za-z0-9_]*$/
const swiftKeywords = new Set('associatedtype break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in init inout internal is let nil operator precedence private protocol public repeat return self static struct subscript super switch throw throws true try typealias var where while'.split(' '))
const entries: Entry[] = []
const swiftDecls: string[] = []
const seen = new Set<string>()

const paths = spec.paths as Record<string, Record<string, OpenApiOp>>
for (const [path, ops] of Object.entries(paths)) {
  for (const [method, op] of Object.entries(ops)) {
    const name = op.operationId as string
    if (!name || seen.has(name)) throw new Error(`duplicate operationId ${name}`)
    if (!swiftId.test(name) || swiftKeywords.has(name)) throw new Error(`bad Swift name ${name}`)
    seen.add(name)
    const params: OpenApiParam[] = op.parameters ?? []
    const pathParams = params.filter((p) => p.in === 'path')
    for (const m of path.match(/\{(\w+)\}/g) ?? []) {
      const field = m.slice(1, -1)
      if (!pathParams.some((p) => p.name === field)) throw new Error(`${name}: path field ${field} not declared`)
    }
    const queryParams = params.filter((p) => p.in === 'query')
    const headerParams = params.filter((p) => p.in === 'header')
    const body = op.requestBody?.content?.['application/json']?.schema
    const { props, required } = body ? objectProps(body) : { props: {}, required: [] as string[] }
    const idempotent = headerParams.some((p) => p.name === 'Idempotency-Key')
    const linkHeader = headerParams.some((p) => p.name === 'X-Link-Token')
    const tokenHeader = linkHeader
    const keyHeader = idempotent && !pathParams.some((p) => p.name === 'requestId')
    const fields: Field[] = [
      ...pathParams.map((p) => ({ name: p.name, in: 'path' as const, required: true })),
      ...queryParams.map((p) => ({ name: p.name, in: 'query' as const, required: p.required === true })),
      ...(tokenHeader ? [{ name: 'token', in: 'header' as const, required: false }] : []),
      ...(keyHeader ? [{ name: 'requestId', in: 'header' as const, required: false }] : []),
      ...Object.keys(props)
        .filter((k) => k !== 'token' || !linkHeader)
        .map((k) => ({ name: k, in: 'body' as const, required: required.includes(k) })),
    ]
    const r200 = response200(op)
    const paged = !!r200 && (() => {
      const b = branches(r200).find((x) => deref(x).type === 'object') ?? {}
      return 'nextCursor' in (deref(b).properties ?? {})
    })()
    const open: string[] = []
    entries.push({ name, fields, sample: r200 ? sample(r200, '', '', open) : null, openPaths: open })
    const q = (v: string[]) => `[${v.map((s) => `"${s}"`).join(', ')}]`
    swiftDecls.push(`    public static let ${name} = Operation(name: "${name}", method: .${method}, path: "${path}", pathFields: ${q(pathParams.map((p) => p.name))}, queryFields: ${q(queryParams.map((p) => p.name))}, headerFields: ${q([...(tokenHeader ? ['token'] : []), ...(keyHeader ? ['requestId'] : [])])}, hasBody: ${body ? 'true' : 'false'}, idempotent: ${idempotent}, paged: ${paged})`)
  }
}

const swift = `public struct Operation: Sendable, Hashable {
    public let name: String
    public let method: HTTPMethod
    public let path: String
    public let pathFields: [String]
    public let queryFields: [String]
    public let headerFields: [String]
    public let hasBody: Bool
    public let idempotent: Bool
    public let paged: Bool
    public init(name: String, method: HTTPMethod, path: String, pathFields: [String], queryFields: [String], headerFields: [String], hasBody: Bool, idempotent: Bool, paged: Bool) {
        self.name = name
        self.method = method
        self.path = path
        self.pathFields = pathFields
        self.queryFields = queryFields
        self.headerFields = headerFields
        self.hasBody = hasBody
        self.idempotent = idempotent
        self.paged = paged
    }
}

public enum HTTPMethod: String, Sendable {
    case get
    case post
    case put
    case patch
    case delete
}

extension Operation {
${swiftDecls.join('\n')}
    public static let all: [Operation] = [
${[...seen].map((n) => `        ${n},`).join('\n')}
    ]
}
`
const manifest = entries
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  .map((e) => JSON.stringify(e))
  .join('\n') + '\n'

if (check) {
  const dir = mkdtempSync(join(tmpdir(), 'ios-ops-'))
  const swiftTmp = join(dir, 'ops.swift')
  const manifestTmp = join(dir, 'ops.json')
  writeFileSync(swiftTmp, swift)
  writeFileSync(manifestTmp, manifest)
  let stale = false
  for (const [label, want, tmp] of [['operations', swiftPath, swiftTmp], ['manifest', manifestPath, manifestTmp]] as const) {
    const current = readFileSync(want, 'utf8')
    const fresh = readFileSync(tmp, 'utf8')
    if (current !== fresh) {
      console.error(`${label} is stale: run npm run api:ios`)
      stale = true
    }
  }
  if (stale) process.exit(1)
  console.log(`current: ${entries.length} operations`)
} else {
  mkdirSync(dirname(swiftPath), { recursive: true })
  writeFileSync(swiftPath, swift)
  mkdirSync(dirname(manifestPath), { recursive: true })
  writeFileSync(manifestPath, manifest)
  console.log(`wrote ${swiftPath} (${entries.length} operations)`)
  console.log(`wrote ${manifestPath}`)
}
