import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'

const hooks = vi.hoisted(() => ({ store: [] as unknown[], at: 0, memo: [] as { fn: unknown; deps: unknown[] }[], refs: [] as { current: unknown }[], effects: [] as unknown[][], queue: [] as (() => void)[] }))
const ui = vi.hoisted(() => ({ refresh: vi.fn(), toastError: vi.fn(), toastSuccess: vi.fn(), posts: [] as { url: string; token: string | null; body: unknown }[] }))
vi.hoisted(() => { process.env.NEXT_PUBLIC_API_BASE_URL = 'http://localhost:3000' })

vi.mock('react', async (load) => ({
  ...(await load<typeof import('react')>()),
  useState: <T,>(initial: T) => {
    const i = hooks.at++
    if (!(i in hooks.store)) hooks.store[i] = initial
    return [hooks.store[i] as T, (value: T) => { hooks.store[i] = value }] as const
  },
  useRef: <T,>(initial: T) => {
    const i = hooks.at++
    if (!(i in hooks.refs)) hooks.refs[i] = { current: initial }
    return hooks.refs[i] as { current: T }
  },
  useEffect: (fn: () => void) => { fn() },
  useLayoutEffect: (fn: () => void, deps: unknown[]) => {
    const i = hooks.at++
    const prev = hooks.effects[i]
    if (!prev || prev.length !== deps.length || prev.some((d, k) => !Object.is(d, deps[k]))) {
      hooks.effects[i] = deps
      hooks.queue.push(fn)
    }
  },
  useCallback: <T,>(fn: T, deps: unknown[]) => {
    const i = hooks.at++
    const prev = hooks.memo[i]
    if (prev && prev.deps.length === deps.length && prev.deps.every((d, k) => Object.is(d, deps[k]))) return prev.fn as T
    hooks.memo[i] = { fn, deps }
    return fn
  },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: ui.refresh, push: vi.fn(), replace: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { error: ui.toastError, success: ui.toastSuccess } }))

const { HowToPayCard, CARD_PENDING_REASON, cardScope, refusalApplies } = await import('@/components/how-to-pay')
const { useAction } = await import('@/lib/client/actions')
const { cancelBooking, markBookingSent } = await import('@/api/sdk.gen')
const { PAY_COPY } = await import('@/lib/format')

vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })

const LINE = 'Your card payment is still processing.'

const howToPay = {
  method: 'venmo', amountCents: 6000, amountText: '$60.00', note: 'Lesson', payeeName: 'Alex Rivera',
  venmo: { handle: 'alex', appUrl: 'venmo://x', webUrl: 'https://venmo.com/x', qr: null }, zelle: null, cash: false,
  sent: null, notReceivedAt: null, canMarkSent: true, sentLabel: 'I paid', payNow: false,
} as never

type Target = { bookingId: string; orderId?: string | null } | { registrationId: string; orderId?: string | null }
type Props = Parameters<typeof HowToPayCard>[0]

const MARKER = 'AbCdEfGhIjKlMnOpQrStUv'
const MARKER_B = 'ZyXwVuTsRqPoNmLkJiHgFe'

const props = (target: Target, marker: string | null | undefined = MARKER): Props => ({ howToPay, target: target as never, token: 'tok', qr: { venmo: null, zelle: null }, sentShownAbove: false, payScope: marker })

function render(p: Props): ReactElement {
  hooks.at = 0
  HowToPayCard(p)
  const queued = hooks.queue.splice(0)
  for (const effect of queued) effect()
  hooks.at = 0
  return HowToPayCard(p) as ReactElement
}

type Node = ReactElement<{ children?: unknown; onClick?: () => Promise<void>; disabled?: boolean; role?: string }>
const kids = (node: unknown): unknown[] => (node && typeof node === 'object' && 'props' in (node as object) ? [(node as Node).props.children].flat(Infinity) : Array.isArray(node) ? node.flat(Infinity) : [])
function walk(node: unknown, visit: (n: Node) => void) {
  if (node && typeof node === 'object' && 'props' in (node as object)) visit(node as Node)
  for (const child of kids(node)) walk(child, visit)
}
const textOf = (node: unknown): string => (typeof node === 'string' ? node : kids(node).map(textOf).join(''))
function buttons(tree: ReactElement): Node[] {
  const out: Node[] = []
  walk(tree, (n) => { if (typeof n.props.onClick === 'function' && n.type !== 'button') out.push(n) })
  return out
}
const paidButton = (tree: ReactElement): Node => buttons(tree).find((b) => textOf(b) === 'I paid')!
const markup = (tree: ReactElement) => renderToStaticMarkup(tree)
const regions = (tree: ReactElement) => (markup(tree).match(/<p[^>]*role="status"[^>]*>[^<]*<\/p>|<p[^>]*role="status"[^>]*\/>/g) ?? [])
const lines = (tree: ReactElement) => regions(tree).filter((r) => r.includes('>') && /<p[^>]*>[^<]+<\/p>/.test(r))

async function noted(sent: Request) {
  if (sent.method === 'GET') return
  ui.posts.push({ url: new URL(sent.url).pathname, token: sent.headers.get('x-link-token'), body: await sent.json() })
}

const FRESH_PAY = { canMarkSent: true, amountCents: 6000, amountText: '$60.00', sent: null }
const T0 = '2026-12-01T00:00:00.000Z'
const fresh = (sent: Request) => new Response(JSON.stringify(new URL(sent.url).pathname.includes('/registrations/')
  ? { days: [], event: {}, registration: { createdAt: T0 }, howToPay: FRESH_PAY }
  : { booking: { createdAt: T0 }, session: { startsAt: T0, endsAt: T0 }, howToPay: FRESH_PAY }), { status: 200 })

function answer(status: number, error?: { message?: string; code?: string; details?: Record<string, unknown> }) {
  vi.stubGlobal('fetch', vi.fn(async (sent: Request) => {
    if (sent.method === 'GET') return fresh(sent)
    await noted(sent)
    return new Response(JSON.stringify(status >= 400 ? { error } : DONE), { status })
  }))
}

const DONE = { booking: {}, session: {}, registration: {}, event: {}, days: [], hosts: [] }
const refused = (reason: string, status: number, code: string) => new Response(JSON.stringify({ error: { message: 'Server says no.', code, details: { reason } } }), { status })

function queued() {
  const answers = Array.from({ length: 4 }, () => {
    let resolve!: (response: Response) => void
    const response = new Promise<Response>((done) => { resolve = done })
    return { resolve, response }
  })
  let next = 0
  vi.stubGlobal('fetch', vi.fn(async (sent: Request) => {
    if (sent.method === 'GET') return fresh(sent)
    const answered = answers[next++]
    await noted(sent)
    return answered.response
  }))
  return {
    refuse: (i: number, reason = 'card_checkout_pending', status = 409, code = 'conflict') => answers[i].resolve(refused(reason, status, code)),
    succeed: (i: number) => answers[i].resolve(new Response(JSON.stringify(DONE), { status: 200 })),
  }
}

function deferred() {
  const q = queued()
  return { refuse: (reason?: string, status?: number, code?: string) => q.refuse(0, reason, status, code), succeed: () => q.succeed(0) }
}

const posted = (times: number) => vi.waitFor(() => expect(ui.posts).toHaveLength(times))

const withState = (patch: Record<string, unknown>, p: Props): Props => ({ ...p, howToPay: { ...(howToPay as object), ...patch } as never })
const clone = (p: Props): Props => ({ ...p, howToPay: JSON.parse(JSON.stringify(p.howToPay)) as never, target: { ...(p.target as object) } as never, qr: { ...p.qr } })

const refusal = (reason: string | undefined) => answer(409, { message: 'Server says no.', code: 'conflict', details: reason ? { reason } : undefined })

beforeEach(() => {
  hooks.store.length = 0
  hooks.memo.length = 0
  hooks.refs.length = 0
  hooks.effects.length = 0
  hooks.queue.length = 0
  hooks.at = 0
  vi.clearAllMocks()
  ui.posts.length = 0
})

async function click(p: Props): Promise<ReactElement> {
  arm(p)()
  await flush()
  return render(p)
}

function arm(p: Props): () => void {
  return () => paidButton(render(p)).props.onClick!()
}

async function flush(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0))
}

describe('F1: the typed card_checkout_pending refusal at the booking I-paid action', () => {
  it('the reason code is the exact typed string and the line is the exact approved copy', () => {
    expect(CARD_PENDING_REASON).toBe('card_checkout_pending')
    expect(PAY_COPY.cardStillProcessing).toBe(LINE)
  })

  for (const [label, target, url] of [
    ['direct booking', { bookingId: 'bkg_1' }, '/v1/bookings/bkg_1/mark-sent'],
    ['booking order', { bookingId: 'bkg_1', orderId: 'ord_1' }, '/v1/orders/ord_1/mark-sent'],
  ] as const) {
    it(`${label}: the refusal shows exactly one inline status line, with no toast, refresh, retry or other change`, async () => {
      refusal('card_checkout_pending')
      const p = props(target)
      const before = render(p)
      const beforeMarkup = markup(before)
      const beforeButtons = buttons(before).map(textOf)
      expect(lines(before)).toEqual([])
      const after = await click(p)
      await posted(1)
      expect(ui.posts[0].url).toBe(url)
      expect(lines(after)).toHaveLength(1)
      expect(lines(after)[0]).toContain(`>${LINE}<`)
      expect(lines(after)[0]).toContain('role="status"')
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.toastSuccess).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
      expect(buttons(after).map(textOf)).toEqual(beforeButtons)
      expect(markup(after).replace(regions(after)[0]!, regions(before)[0]!)).toBe(beforeMarkup)
      expect(markup(after).match(/Your card payment is still processing\./g)).toHaveLength(1)
      expect(paidButton(after).props.disabled).toBeFalsy()
    })
  }

  it('shows no retry, resume or expiry wording and adds no control', async () => {
    refusal('card_checkout_pending')
    const after = await click(props({ bookingId: 'bkg_1' }))
    const m = markup(after)
    expect(m).not.toMatch(/retry|try again|resume|expire|continue|verified|received/i)
    expect(buttons(after).map(textOf)).toEqual(['I paid'])
  })

  it('a second refused attempt keeps exactly one line and records nothing between attempts', async () => {
    refusal('card_checkout_pending')
    const p = props({ bookingId: 'bkg_1' })
    await click(p)
    const again = await click(p)
    await posted(2)
    expect(lines(again)).toHaveLength(1)
    expect(ui.refresh).not.toHaveBeenCalled()
    expect(ui.toastError).not.toHaveBeenCalled()
  })

  it('a later successful attempt clears the line and refreshes once, like any success', async () => {
    refusal('card_checkout_pending')
    const p = props({ bookingId: 'bkg_1' })
    expect(lines(await click(p))).toHaveLength(1)
    answer(200)
    const done = await click(p)
    expect(lines(done)).toEqual([])
    expect(ui.refresh).toHaveBeenCalledTimes(1)
    expect(ui.toastError).not.toHaveBeenCalled()
  })

  it('sends the same request body as before: no extra field is added for the refusal handling', async () => {
    refusal('card_checkout_pending')
    await click(props({ bookingId: 'bkg_1' }))
    expect(ui.posts[0]).toEqual({ url: '/v1/bookings/bkg_1/mark-sent', token: 'tok', body: { method: 'venmo' } })
    ui.posts.length = 0
    await click(props({ bookingId: 'bkg_1', orderId: 'ord_1' }))
    expect(ui.posts[0]).toEqual({ url: '/v1/orders/ord_1/mark-sent', token: null, body: { method: 'venmo' } })
  })
})

describe('one stable status region, mounted before the refusal and updated in place', () => {
  const EMPTY = '<p role="status"></p>'

  for (const [label, target] of [['direct booking', { bookingId: 'bkg_1' }], ['booking order', { bookingId: 'bkg_1', orderId: 'ord_1' }]] as const) {
    it(`${label}: exactly one role=status region exists from the first render, empty and unstyled, directly after the I-paid controls`, () => {
      const first = render(props(target))
      const m = markup(first)
      expect(m.match(/role="status"/g)).toHaveLength(1)
      expect(regions(first)).toEqual([EMPTY])
      expect(lines(first)).toEqual([])
      expect(m).not.toMatch(/aria-live|aria-atomic|role="alert"/)
      expect(m.indexOf('I paid')).toBeGreaterThan(-1)
      expect(m.indexOf(EMPTY)).toBeGreaterThan(m.indexOf('I paid'))
      expect(m.slice(m.indexOf('I paid')).replace(/^I paid<\/button><\/div>/, '')).toContain(EMPTY)
      expect(m.replace(EMPTY, '').includes(LINE)).toBe(false)
    })

    it(`${label}: the refusal fills the SAME region (same element position, still one status signal, no alert, no second element)`, async () => {
      refusal('card_checkout_pending')
      const p = props(target)
      const before = markup(render(p))
      const after = markup(await click(p))
      expect(after.match(/role="status"/g)).toHaveLength(1)
      expect(after.indexOf('role="status"')).toBe(before.indexOf('role="status"'))
      expect(after).toContain(`<p role="status" class="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">${LINE}</p>`)
      expect(after).not.toMatch(/aria-live|aria-atomic|role="alert"/)
      expect(after.match(/Your card payment is still processing\./g)).toHaveLength(1)
      expect(ui.toastError).not.toHaveBeenCalled()
    })

    it(`${label}: after a later success the region is empty again and stays mounted`, async () => {
      refusal('card_checkout_pending')
      const p = props(target)
      await click(p)
      answer(200)
      const done = await click(p)
      expect(regions(done)).toEqual([EMPTY])
    })

    it(`${label}: other refusals and errors leave the region empty (they use the toast only)`, async () => {
      refusal('claim_pending')
      const after = await click(props(target))
      expect(regions(after)).toEqual([EMPTY])
      expect(ui.toastError).toHaveBeenCalledTimes(1)
    })
  }

  it('registrations and Camp orders mount NO status region at all, so their markup is unchanged', async () => {
    for (const target of [{ registrationId: 'reg_1' }, { registrationId: 'reg_1', orderId: 'ord_1' }] as const) {
      const first = markup(render(props(target)))
      expect(first).not.toContain('role="status"')
      refusal('card_checkout_pending')
      const after = markup(await click(props(target)))
      expect(after).not.toContain('role="status"')
      expect(after).toBe(first)
    }
  })

  it('the region is not mounted when there are no I-paid controls to attach it to', () => {
    const noControls = { ...(howToPay as object), canMarkSent: false } as never
    const m = markup(render({ ...props({ bookingId: 'bkg_1' }), howToPay: noControls }))
    expect(m).not.toContain('role="status"')
    const noSend = { ...(howToPay as object), venmo: null, zelle: null, cash: true } as never
    expect(markup(render({ ...props({ bookingId: 'bkg_1' }), howToPay: noSend }))).not.toContain('role="status"')
  })

  it('source: one status region in the card, kept mounted by an unconditional element inside the I-paid condition (never conditionally created on refusal)', async () => {
    const { readFileSync } = await import('fs')
    const card = readFileSync('src/components/how-to-pay.tsx', 'utf8')
    expect(card.match(/role="status"/g)).toHaveLength(1)
    expect(card).not.toMatch(/\{cardPending && </)
    expect(card).not.toMatch(/aria-live|aria-atomic/)
    expect(card).toContain('{cardPending ? PAY_COPY.cardStillProcessing : null}')
  })
})

describe('everything else keeps its existing behavior', () => {
  const others: [string, () => void][] = [
    ['a different typed reason', () => refusal('claim_pending')],
    ['no reason at all', () => refusal(undefined)],
    ['the reason with different case', () => refusal('Card_Checkout_Pending')],
    ['the reason with whitespace', () => refusal(' card_checkout_pending')],
    ['a reason that only contains the code', () => refusal('card_checkout_pending_x')],
    ['a server error', () => answer(500, { message: 'Boom', code: 'internal' })],
    ['a 403 with the same code string in the message only', () => answer(403, { message: 'card_checkout_pending', code: 'forbidden' })],
  ]
  for (const target of [{ bookingId: 'bkg_1' }, { bookingId: 'bkg_1', orderId: 'ord_1' }] as const) {
    for (const [label, arrange] of others) {
      it(`booking ${'orderId' in target ? 'order' : 'direct'}: ${label} still toasts the error and shows no line`, async () => {
        arrange()
        const after = await click(props(target))
        expect(ui.toastError).toHaveBeenCalledTimes(1)
        expect(lines(after)).toEqual([])
        expect(ui.refresh).not.toHaveBeenCalled()
      })
    }
  }

  it('a network failure still toasts and shows no line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const after = await click(props({ bookingId: 'bkg_1' }))
    expect(ui.toastError).toHaveBeenCalledWith('Something went wrong.')
    expect(lines(after)).toEqual([])
  })

  it('a successful booking attempt behaves as before: refresh once, no toast, no line', async () => {
    answer(200)
    const after = await click(props({ bookingId: 'bkg_1' }))
    expect(ui.refresh).toHaveBeenCalledTimes(1)
    expect(ui.toastError).not.toHaveBeenCalled()
    expect(lines(after)).toEqual([])
  })
})

describe('registrations, Camp and Money are unchanged', () => {
  for (const [label, target, url] of [
    ['a registration', { registrationId: 'reg_1' }, '/v1/registrations/reg_1/mark-sent'],
    ['a registration order (Camp)', { registrationId: 'reg_1', orderId: 'ord_1' }, '/v1/orders/ord_1/mark-sent'],
  ] as const) {
    it(`${label}: the same refusal still toasts the server message and shows no line`, async () => {
      refusal('card_checkout_pending')
      const after = await click(props(target))
      expect(ui.posts[0].url).toBe(url)
      expect(ui.toastError).toHaveBeenCalledTimes(1)
      expect(ui.toastError).toHaveBeenCalledWith('Server says no.')
      expect(lines(after)).toEqual([])
      expect(markup(after)).not.toContain(LINE)
      expect(ui.refresh).not.toHaveBeenCalled()
    })

    it(`${label}: success still refreshes once`, async () => {
      answer(200)
      const after = await click(props(target))
      expect(ui.refresh).toHaveBeenCalledTimes(1)
      expect(lines(after)).toEqual([])
    })
  }

  it('useAction without the opt-in toasts every error exactly as before, including this reason', async () => {
    refusal('card_checkout_pending')
    hooks.at = 0
    const plain = useAction(cancelBooking)
    expect(await plain.run({ path: { bookingId: 'bkg_1' }, body: {} })).toBeUndefined()
    expect(ui.toastError).toHaveBeenCalledWith('Server says no.')
  })

  it('useAction with the opt-in for a different reason still toasts, and only the named reason is quiet', async () => {
    const refused = vi.fn()
    hooks.at = 0
    const cmd = useAction(markBookingSent, { quiet: { reason: 'card_checkout_pending', onRefused: refused } })
    refusal('other_reason')
    await cmd.run({ path: { bookingId: 'bkg_1' }, body: { method: 'venmo' } })
    expect(ui.toastError).toHaveBeenCalledTimes(1)
    expect(refused).not.toHaveBeenCalled()
    refusal('card_checkout_pending')
    await cmd.run({ path: { bookingId: 'bkg_1' }, body: { method: 'venmo' } })
    expect(ui.toastError).toHaveBeenCalledTimes(1)
    expect(refused).toHaveBeenCalledTimes(1)
  })
})

describe('source pins', () => {
  it('only the shared pay card opts in, only for the booking context, and the approved line exists in one place', async () => {
    const { readFileSync, readdirSync, statSync } = await import('fs')
    const { join } = await import('path')
    const files: string[] = []
    const walk2 = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n)
        if (statSync(p).isDirectory()) walk2(p)
        else if (/\.(ts|tsx)$/.test(n)) files.push(p)
      }
    }
    walk2('src')
    const optIns = files.filter((f) => /useAction\(mark\w+Sent, \{ quiet/.test(readFileSync(f, 'utf8')))
    expect(optIns).toEqual(['src/components/how-to-pay.tsx'])
    const card = readFileSync('src/components/how-to-pay.tsx', 'utf8')
    expect(card).toContain("const quiet = marker ? {")
    expect(card).toContain('useAction(markRegistrationSent)')
    expect(card).toContain('useAction(markBookingSent, { quiet })')
    expect(card).toContain('useAction(markOrderSent, { quiet })')
    expect(files.filter((f) => readFileSync(f, 'utf8').includes(LINE))).toEqual(['src/lib/format.ts'])
    expect(files.filter((f) => !f.startsWith('src/server/') && /card_checkout_pending/.test(readFileSync(f, 'utf8'))).sort()).toEqual(['src/components/how-to-pay.tsx'])
  })
})


describe('the notice is bound to its initiating target and to the authoritative payment and claim state', () => {
  const EMPTY = '<p role="status"></p>'
  const A = { bookingId: 'bkg_A' }
  const B = { bookingId: 'bkg_B' }

  for (const [label, withOrder] of [['direct booking', false], ['booking order', true]] as const) {
    const target = (t: { bookingId: string }) => (withOrder ? { ...t, orderId: `ord_${t.bookingId}` } : t)

    it(`${label}: a refusal that returns after navigating to another booking never populates the new card, toasts or refreshes`, async () => {
      const d = deferred()
      const pa = props(target(A))
      const go = arm(pa)
      go()
      const afterNav = render(props(target(B)))
      expect(regions(afterNav)).toEqual([EMPTY])
      d.refuse()
      await flush()
      expect(regions(render(props(target(B))))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
      expect(markup(render(props(target(B))))).not.toContain(LINE)
    })

    it(`${label}: a line shown for one booking is gone on the first render of another and does not return when coming back`, async () => {
      refusal('card_checkout_pending')
      await click(props(target(A)))
      expect(lines(render(props(target(A))))).toHaveLength(1)
      expect(regions(render(props(target(B))))).toEqual([EMPTY])
      expect(regions(render(props(target(A))))).toEqual([EMPTY])
    })

    it(`${label}: a refusal returning after the claim or payment state changed does not populate the region`, async () => {
      const d = deferred()
      const pa = props(target(A))
      const go = arm(pa)
      go()
      render(withState({ sent: { method: 'venmo', at: '2026-12-04T10:00:00.000Z', amountCents: 6000, backCents: 0 } }, pa))
      d.refuse()
      await flush()
      expect(regions(render(withState({ sent: { method: 'venmo', at: '2026-12-04T10:00:00.000Z', amountCents: 6000, backCents: 0 } }, pa)))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
    })

    it(`${label}: removing the I paid control clears a shown line and restoring it does not bring the line back`, async () => {
      refusal('card_checkout_pending')
      const pa = props(target(A))
      expect(lines(await click(pa))).toHaveLength(1)
      const removed = render(withState({ canMarkSent: false }, pa))
      expect(markup(removed)).not.toContain('role="status"')
      expect(markup(removed)).not.toContain(LINE)
      const restored = render(pa)
      expect(regions(restored)).toEqual([EMPTY])
      expect(markup(restored)).not.toContain(LINE)
    })

    it(`${label}: a refusal returning after the control was removed and restored is discarded`, async () => {
      const d = deferred()
      const pa = props(target(A))
      const go = arm(pa)
      go()
      await posted(1)
      expect(markup(render(withState({ canMarkSent: false }, pa)))).not.toContain('role="status"')
      expect(regions(render(pa))).toEqual([EMPTY])
      d.refuse()
      await flush()
      expect(regions(render(pa))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
    })

    it(`${label}: an identical re-render with new object identities keeps a shown line and still accepts an in-flight refusal`, async () => {
      refusal('card_checkout_pending')
      const pa = props(target(A))
      await click(pa)
      expect(lines(render(clone(pa)))).toHaveLength(1)
      hooks.store.length = 0
      hooks.refs.length = 0
      hooks.effects.length = 0
      hooks.memo.length = 0
      const d = deferred()
      const go = arm(pa)
      go()
      expect(regions(render(clone(pa)))).toEqual([EMPTY])
      d.refuse()
      await flush()
      expect(lines(render(clone(pa)))).toHaveLength(1)
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
    })

    it(`${label}: a late SUCCESS after navigating away still refreshes like any success and shows no line`, async () => {
      const d = deferred()
      const go = arm(props(target(A)))
      go()
      render(props(target(B)))
      d.succeed()
      await flush()
      expect(ui.refresh).toHaveBeenCalledTimes(1)
      expect(lines(render(props(target(B))))).toEqual([])
    })
  }

  it('a late NON-matching error after navigating away still toasts exactly as before', async () => {
    const d = deferred()
    const go = arm(props(A))
    go()
    render(props(B))
    d.refuse('claim_pending')
    await flush()
    expect(ui.toastError).toHaveBeenCalledTimes(1)
    expect(lines(render(props(B)))).toEqual([])
  })

  it('the scope covers target, marker and the authoritative payment and claim fields, and ignores identity, the link token and unrelated fields', () => {
    const base = props(A)
    const s = cardScope(base.howToPay, base.target as never, MARKER)
    expect(cardScope(clone(base).howToPay, { ...(base.target as object) } as never, MARKER)).toBe(s)
    expect(cardScope(withState({ payeeName: 'Someone Else', note: 'x', amountText: '$1' }, base).howToPay, base.target as never, MARKER)).toBe(s)
    expect(cardScope.length).toBe(3)
    const changed = [
      cardScope(base.howToPay, { bookingId: 'bkg_B' } as never, MARKER),
      cardScope(base.howToPay, { bookingId: 'bkg_A', orderId: 'ord_1' } as never, MARKER),
      cardScope(base.howToPay, base.target as never, MARKER_B),
      cardScope(base.howToPay, base.target as never, null),
      cardScope(withState({ canMarkSent: false }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ method: 'zelle' }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ payNow: true }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ amountCents: 7000 }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ sentLabel: 'Sent' }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ sent: { method: 'venmo', at: '2026-12-04T10:00:00.000Z', amountCents: 6000, backCents: 0 } }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ notReceivedAt: '2026-12-04T10:00:00.000Z' }, base).howToPay, base.target as never, MARKER),
      cardScope(withState({ zelle: { qr: null, contact: 'a@b.c' } }, base).howToPay, base.target as never, MARKER),
    ]
    expect(new Set([s, ...changed]).size).toBe(changed.length + 1)
  })
})

describe('parity with the app: HTTP 409 plus the conflict code plus the exact reason', () => {
  const others: [string, number, string][] = [
    ['409 with a different code', 409, 'bad_request'], ['403 with the conflict code', 403, 'conflict'], ['422 with the conflict code', 422, 'conflict'],
    ['400 with the conflict code', 400, 'conflict'], ['500 with the conflict code', 500, 'conflict'], ['409 with an empty code', 409, ''],
  ]
  for (const target of [{ bookingId: 'bkg_1' }, { bookingId: 'bkg_1', orderId: 'ord_1' }] as const) {
    for (const [label, status, code] of others) {
      it(`booking ${'orderId' in target ? 'order' : 'direct'}: the exact reason on ${label} still toasts and shows no line`, async () => {
        answer(status, { message: 'Server says no.', code, details: { reason: 'card_checkout_pending' } })
        const after = await click(props(target))
        expect(ui.toastError).toHaveBeenCalledTimes(1)
        expect(lines(after)).toEqual([])
        expect(ui.refresh).not.toHaveBeenCalled()
      })
    }
  }

  it('useAction requires every supplied matcher: a wrong status or code with the right reason is not quiet', async () => {
    const refused = vi.fn()
    hooks.at = 0
    const cmd = useAction(markBookingSent, { quiet: { reason: 'card_checkout_pending', status: 409, code: 'conflict', onRefused: refused } })
    answer(409, { message: 'no', code: 'conflict', details: { reason: 'card_checkout_pending' } })
    await cmd.run({ path: { bookingId: 'b' }, body: { method: 'venmo' } })
    expect([refused.mock.calls.length, ui.toastError.mock.calls.length]).toEqual([1, 0])
    answer(400, { message: 'no', code: 'conflict', details: { reason: 'card_checkout_pending' } })
    await cmd.run({ path: { bookingId: 'b' }, body: { method: 'venmo' } })
    answer(409, { message: 'no', code: 'forbidden', details: { reason: 'card_checkout_pending' } })
    await cmd.run({ path: { bookingId: 'b' }, body: { method: 'venmo' } })
    expect([refused.mock.calls.length, ui.toastError.mock.calls.length]).toEqual([1, 2])
  })

  it('source: the card binds scope with a layout effect, requires 409 and conflict, and takes only the opaque marker (no viewer, actor or auth input)', async () => {
    const { readFileSync } = await import('fs')
    const card = readFileSync('src/components/how-to-pay.tsx', 'utf8')
    expect(card).toContain('const CARD_PENDING_STATUS = 409')
    expect(card).toContain("const CARD_PENDING_CODE = 'conflict'")
    expect(card).toContain('useLayoutEffect(')
    expect(card).toContain('cardScope(h, target, marker)')
    expect(card).not.toMatch(/userId|viewer|actor|authSession|cookie|session/i)
    expect(card.slice(card.indexOf('export function cardScope'), card.indexOf('export function HowToPayCard'))).not.toMatch(/token/)
  })
})


describe('the opaque viewer marker: a replaced session invalidates, a missing or malformed marker keeps the toast', () => {
  const EMPTY = '<p role="status"></p>'
  const A = { bookingId: 'bkg_A' }
  const targets: [string, Target][] = [['direct booking', A], ['booking order', { ...A, orderId: 'ord_A' }]]

  for (const [label, target] of targets) {
    for (const bad of [null, undefined, '', 'short', 'AbCdEfGhIjKlMnOpQrStU', 'AbCdEfGhIjKlMnOpQrStUvW', 'AbCdEfGhIjKlMnOpQrSt!v', ' AbCdEfGhIjKlMnOpQrStUv', 5, {}] as const) {
      it(`${label}: a link token with ${JSON.stringify(bad) ?? 'undefined'} as the marker gives the default toast, no quiet handler and no status region`, async () => {
        refusal('card_checkout_pending')
        const p = { ...props(target), payScope: bad as never }
        expect(markup(render(p))).not.toContain('role="status"')
        const after = await click(p)
        expect(ui.toastError).toHaveBeenCalledTimes(1)
        expect(ui.toastError).toHaveBeenCalledWith('Server says no.')
        expect(markup(after)).not.toContain('role="status"')
        expect(markup(after)).not.toContain(LINE)
        expect(ui.refresh).not.toHaveBeenCalled()
        await posted(1)
      })
    }

    it(`${label}: a replaced session (new marker, identical data) clears a shown notice and it does not return when the old marker comes back`, async () => {
      refusal('card_checkout_pending')
      const pa = props(target, MARKER)
      expect(lines(await click(pa))).toHaveLength(1)
      expect(regions(render(props(target, MARKER_B)))).toEqual([EMPTY])
      expect(regions(render(pa))).toEqual([EMPTY])
    })

    it(`${label}: a refusal that returns after a same-data refresh with a new marker is discarded: no region update, no toast, no refresh`, async () => {
      const d = deferred()
      const go = arm(props(target, MARKER))
      go()
      expect(regions(render(props(target, MARKER_B)))).toEqual([EMPTY])
      d.refuse()
      await flush()
      expect(regions(render(props(target, MARKER_B)))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
    })

    it(`${label}: a refusal for the current marker after a same-data refresh with the SAME marker is still shown`, async () => {
      const d = deferred()
      const pa = props(target, MARKER)
      const go = arm(pa)
      go()
      render(clone(pa))
      d.refuse()
      await flush()
      expect(lines(render(clone(pa)))).toHaveLength(1)
    })

    it(`${label}: the link token is not part of the notice state: changing it keeps the notice, and no state or ref holds it`, async () => {
      refusal('card_checkout_pending')
      const secret = 'SECRET-LINK-TOKEN-123'
      const pa = { ...props(target), token: secret }
      expect(lines(await click(pa))).toHaveLength(1)
      expect(JSON.stringify([hooks.store, hooks.refs.map((r) => r.current), hooks.effects])).not.toContain(secret)
      expect(lines(render({ ...pa, token: 'another-token' }))).toHaveLength(1)
      expect(ui.posts[0].token).toBe('orderId' in target ? null : secret)
    })

    it(`${label}: the marker never appears in the markup and is never sent to the server`, async () => {
      refusal('card_checkout_pending')
      const pa = props(target)
      const after = await click(pa)
      expect(markup(render(pa))).not.toContain(MARKER)
      expect(markup(after)).not.toContain(MARKER)
      expect(JSON.stringify(ui.posts)).not.toContain(MARKER)
    })
  }
})


describe('per-request binding: a refusal belongs to the request that dispatched it, and booking activation is guarded synchronously', () => {
  const EMPTY = '<p role="status"></p>'
  const A = { bookingId: 'bkg_A' }
  const Bt = { bookingId: 'bkg_B' }
  const targets: [string, (t: { bookingId: string }) => Target][] = [
    ['direct booking', (t) => t],
    ['booking order', (t) => ({ ...t, orderId: `ord_${t.bookingId}` })],
  ]
  const busyRef = () => hooks.refs.filter(Boolean).find((r) => r.current === true)!

  for (const [label, target] of targets) {
    it(`${label}: two activations in the same tick dispatch exactly once and show one line`, async () => {
      const q = queued()
      const go = arm(props(target(A)))
      go()
      go()
      await posted(1)
      q.refuse(0)
      await flush()
      expect(lines(render(props(target(A))))).toHaveLength(1)
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
    })

    it(`${label}: handlers captured from two different renders share the guard, so a stale closure cannot dispatch a second request`, async () => {
      const q = queued()
      const h1 = arm(props(target(A)))
      const h2 = arm(clone(props(target(A))))
      h1()
      h2()
      await posted(1)
      q.succeed(0)
      await flush()
      expect(ui.refresh).toHaveBeenCalledTimes(1)
    })

    for (const [outcome, settle] of [
      ['a matching refusal', (q: ReturnType<typeof queued>) => q.refuse(0)],
      ['a success', (q: ReturnType<typeof queued>) => q.succeed(0)],
      ['a non-matching error', (q: ReturnType<typeof queued>) => q.refuse(0, 'claim_pending')],
      ['a 500', (q: ReturnType<typeof queued>) => q.refuse(0, 'card_checkout_pending', 500, 'server_error')],
    ] as const) {
      it(`${label}: the guard is released after ${outcome}, so the next activation dispatches`, async () => {
        const q = queued()
        const p = props(target(A))
        arm(p)()
        settle(q)
        await flush()
        arm(p)()
        await posted(2)
        q.succeed(1)
        await flush()
      })
    }

    it(`${label}: A pending, scope changes, B is blocked in the card, A refuses late: nothing is attributed to B, then B dispatches and owns its own refusal`, async () => {
      const q = queued()
      const goA = arm(props(target(A)))
      goA()
      await posted(1)
      const treeB = render(props(target(Bt)))
      expect(paidButton(treeB).props.disabled).toBe(true)
      await paidButton(treeB).props.onClick!()
      expect(ui.posts[0].url).toBe('orderId' in target(A) ? '/v1/orders/ord_bkg_A/mark-sent' : '/v1/bookings/bkg_A/mark-sent')
      q.refuse(0)
      await flush()
      expect(regions(render(props(target(Bt))))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
      expect(ui.refresh).not.toHaveBeenCalled()
      const goB = arm(props(target(Bt)))
      goB()
      await posted(2)
      q.refuse(1)
      await flush()
      expect(lines(render(props(target(Bt))))).toHaveLength(1)
      expect(regions(render(props(target(A))))).toEqual([EMPTY])
    })

    it(`${label}: even with the guard bypassed, A's late refusal is rejected by its own captured generation and scope and B keeps its own`, async () => {
      const q = queued()
      const goA = arm(props(target(A)))
      goA()
      await posted(1)
      render(props(target(Bt)))
      busyRef().current = false
      const goB = arm(props(target(Bt)))
      goB()
      await posted(2)
      q.refuse(0)
      await flush()
      expect(regions(render(props(target(Bt))))).toEqual([EMPTY])
      expect(ui.toastError).not.toHaveBeenCalled()
      q.refuse(1)
      await flush()
      expect(lines(render(props(target(Bt))))).toHaveLength(1)
    })

    it(`${label}: with the guard bypassed, B refusing FIRST and A refusing late leaves exactly B's single line`, async () => {
      const q = queued()
      const goA = arm(props(target(A)))
      goA()
      await posted(1)
      render(props(target(Bt)))
      busyRef().current = false
      const goB = arm(props(target(Bt)))
      goB()
      await posted(2)
      q.refuse(1)
      await flush()
      expect(lines(render(props(target(Bt))))).toHaveLength(1)
      q.refuse(0)
      await flush()
      expect(lines(render(props(target(Bt))))).toHaveLength(1)
      expect(markup(render(props(target(Bt)))).match(/Your card payment is still processing\./g)).toHaveLength(1)
      expect(ui.toastError).not.toHaveBeenCalled()
    })

    it(`${label}: a second dispatch in the same scope (guard bypassed) invalidates the first attempt's callback`, async () => {
      const q = queued()
      const p = props(target(A))
      const go1 = arm(p)
      go1()
      await posted(1)
      busyRef().current = false
      const go2 = arm(p)
      go2()
      await posted(2)
      q.refuse(0)
      await flush()
      expect(regions(render(p))).toEqual([EMPTY])
      q.refuse(1)
      await flush()
      expect(lines(render(p))).toHaveLength(1)
    })
  }

  it('registration and Camp cards keep their unguarded default: two activations in the same tick still dispatch twice, with no quiet path', async () => {
    for (const target of [{ registrationId: 'reg_1' }, { registrationId: 'reg_1', orderId: 'ord_1' }] as const) {
      ui.posts.length = 0
      const q = queued()
      const go = arm(props(target))
      go()
      go()
      await posted(2)
      q.succeed(0)
      q.succeed(1)
      await flush()
      expect(markup(render(props(target)))).not.toContain('role="status"')
    }
  })

  it('refusalApplies requires both the same generation and the same scope', () => {
    const base = { generation: 3, scope: 's' }
    expect(refusalApplies(base, { generation: 3, scope: 's' })).toBe(true)
    expect(refusalApplies(base, { generation: 4, scope: 's' })).toBe(false)
    expect(refusalApplies(base, { generation: 3, scope: 't' })).toBe(false)
    expect(refusalApplies(base, { generation: 4, scope: 't' })).toBe(false)
    expect(refusalApplies(base, { generation: 2, scope: 's' })).toBe(false)
  })

  it('source: the guard is taken before the first await, released in a finally, only for booking targets, and the callback is per call', async () => {
    const { readFileSync } = await import('fs')
    const card = readFileSync('src/components/how-to-pay.tsx', 'utf8')
    const markSent = card.slice(card.indexOf('const markSent = async'), card.indexOf('const available: DirectMethod[]'))
    expect(markSent.indexOf('busy.current = true')).toBeGreaterThan(-1)
    expect(markSent.indexOf('busy.current = true')).toBeLessThan(markSent.indexOf('await'))
    expect(markSent).toMatch(/finally \{\s*if \(target\.bookingId\) busy\.current = false/)
    expect(markSent.match(/\{ onRefused \}/g)).toHaveLength(2)
    expect(markSent).toContain('refusalApplies(dispatched, { generation: generation.current, scope: current.current })')
    expect(card).not.toContain('initiated')
    expect(card).not.toMatch(/onRefused: refused/)
  })
})

describe('useAction: a per-call refusal handler takes precedence and defaults are unchanged', () => {
  const body = { path: { bookingId: 'b' }, body: { method: 'venmo' as const } }
  const exact = { message: 'no', code: 'conflict', details: { reason: 'card_checkout_pending' } }

  it('uses the per-call handler, falls back to the option handler, and toasts when neither exists', async () => {
    const perCall = vi.fn()
    const option = vi.fn()
    answer(409, exact)
    hooks.at = 0
    const both = useAction(markBookingSent, { quiet: { reason: 'card_checkout_pending', status: 409, code: 'conflict', onRefused: option } })
    await both.run(body, { onRefused: perCall })
    expect([perCall.mock.calls.length, option.mock.calls.length, ui.toastError.mock.calls.length]).toEqual([1, 0, 0])
    await both.run(body)
    expect([perCall.mock.calls.length, option.mock.calls.length, ui.toastError.mock.calls.length]).toEqual([1, 1, 0])
    const neither = useAction(markBookingSent, { quiet: { reason: 'card_checkout_pending', status: 409, code: 'conflict' } })
    await neither.run(body)
    expect([perCall.mock.calls.length, option.mock.calls.length, ui.toastError.mock.calls.length]).toEqual([1, 1, 1])
  })

  it('a per-call handler never fires for a non-matching error or for a command with no quiet option, and plain callers are unchanged', async () => {
    const perCall = vi.fn()
    hooks.at = 0
    const quiet = useAction(markBookingSent, { quiet: { reason: 'card_checkout_pending', status: 409, code: 'conflict' } })
    answer(409, { message: 'no', code: 'conflict', details: { reason: 'something_else' } })
    await quiet.run(body, { onRefused: perCall })
    answer(400, exact)
    await quiet.run(body, { onRefused: perCall })
    expect(perCall).not.toHaveBeenCalled()
    expect(ui.toastError).toHaveBeenCalledTimes(2)
    const plain = useAction(markBookingSent)
    answer(409, exact)
    await plain.run(body, { onRefused: perCall })
    expect(perCall).not.toHaveBeenCalled()
    expect(ui.toastError).toHaveBeenCalledTimes(3)
  })
})
