import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { PassThrough } from 'node:stream'
import Module, { createRequire } from 'node:module'
import { join } from 'node:path'

/**
 * Runs a rendered Server Component tree through Next's real React Server Components serializer
 * (react-server-dom-webpack, the one `next dev` and `next build` use), so a prop that cannot cross
 * to a Client Component fails here exactly as it does on the route.
 *
 * Server components are called here and resolved to host elements and Client Component elements; each Client
 * Component is swapped for a client reference, and the serializer then checks the props it receives.
 * React's server build is loaded by path for the serializer only, so the rest of the process keeps normal React.
 */
type Loader = { _load: (request: string, ...rest: unknown[]) => unknown }
type Serializer = {
  registerClientReference: (fn: () => void, id: string, name: string) => (...a: unknown[]) => unknown
  renderToPipeableStream: (model: unknown, manifest: unknown, options: { onError: (e: unknown) => void }) => { pipe: (dest: PassThrough) => void }
}

let serializer: Serializer | null = null
function load(): Serializer {
  if (serializer) return serializer
  const nodeRequire = createRequire(join(process.cwd(), 'package.json'))
  const loader = Module as unknown as Loader
  const original = loader._load
  const reactServer = join(process.cwd(), 'node_modules/react/cjs/react.react-server.development.js')
  const domServer = join(process.cwd(), 'node_modules/react-dom/cjs/react-dom.react-server.development.js')
  loader._load = function (request: string, ...rest: unknown[]) {
    if (request === 'react') return original.call(this, reactServer, ...rest)
    if (request === 'react-dom') return original.call(this, domServer, ...rest)
    return original.call(this, request, ...rest)
  }
  try {
    serializer = nodeRequire('next/dist/compiled/react-server-dom-webpack/server.node.js') as Serializer
  } finally {
    loader._load = original
  }
  return serializer
}

const FORWARD_REF = Symbol.for('react.forward_ref')
const FRAGMENT = Symbol.for('react.fragment')

export interface ServerTreeOptions {
  /** Names of Client Components. */
  client: ReadonlySet<string>
}

/** Resolves server components to their output; client components become client references with their props untouched. */
export async function toServerModel(node: ReactNode, opts: ServerTreeOptions, refs: Map<string, ReturnType<Serializer['registerClientReference']>> = new Map()): Promise<{ model: ReactNode; refs: Map<string, ReturnType<Serializer['registerClientReference']>> }> {
  const { registerClientReference } = load()
  const walk = async (n: ReactNode): Promise<ReactNode> => {
    if (Array.isArray(n)) return Promise.all(n.map(walk))
    if (!isValidElement(n)) return n
    const el = n as ReactElement<Record<string, unknown>>
    const props = el.props ?? {}
    const type = el.type as unknown
    const kids = props.children === undefined ? {} : { children: await walk(props.children as ReactNode) }
    if (typeof type === 'string') return createElement(type, { ...props, ...kids, key: el.key } as never)
    if (type === FRAGMENT) return await walk(props.children as ReactNode)
    if (typeof type === 'function') {
      const name = (type as { name: string }).name
      if (opts.client.has(name)) {
        if (!refs.has(name)) refs.set(name, registerClientReference(() => undefined, name, 'default'))
        return createElement(refs.get(name) as never, { ...props, ...kids, key: el.key } as never)
      }
      return walk((await (type as (p: unknown) => ReactNode | Promise<ReactNode>)(props)) as ReactNode)
    }
    if (type && typeof type === 'object' && (type as { $$typeof?: symbol }).$$typeof === FORWARD_REF) {
      const wrapped = type as { displayName?: string; render: ((p: unknown, r: unknown) => ReactNode) & { name: string } }
      const name = wrapped.displayName ?? wrapped.render.name
      if (opts.client.has(name)) {
        if (!refs.has(name)) refs.set(name, registerClientReference(() => undefined, name, 'default'))
        return createElement(refs.get(name) as never, { ...props, ...kids, key: el.key } as never)
      }
      return walk(wrapped.render(props, null))
    }
    throw new Error(`toServerModel cannot resolve element type ${String(type)}`)
  }
  return { model: await walk(node), refs }
}

/** Serializes the model with the real RSC serializer and returns every error it reports. */
export async function serializeErrors(node: ReactNode, opts: ServerTreeOptions): Promise<string[]> {
  const { renderToPipeableStream } = load()
  const { model, refs } = await toServerModel(node, opts)
  const manifest: Record<string, { id: string; name: string; chunks: string[] }> = {}
  for (const name of refs.keys()) manifest[`${name}#default`] = { id: name, name: 'default', chunks: [] }
  const errors: string[] = []
  await new Promise<void>((resolve) => {
    const sink = new PassThrough()
    sink.on('data', () => undefined)
    sink.on('end', resolve)
    renderToPipeableStream(model, manifest, { onError: (e) => { errors.push(e instanceof Error ? e.message : String(e)) } }).pipe(sink)
  })
  return errors
}
