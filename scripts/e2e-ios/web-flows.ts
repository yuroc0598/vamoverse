import { ACCOUNT_COPY, BACK_COPY, EVENT_MINE_COPY, CHAT_LABELS, CHAT_LIST_COPY, CONNECT_COPY, INVITE_TO_SHEET_COPY, MESSAGE_COPY, PERSON_COPY, REQUEST_COPY, STUDENT_LABELS, THREAD_COPY, PHOTO_SHEET_COPY, SESSION_MINE_COPY, AUTH_COPY, INVITE_COPY, PHONE_INVITE_COPY, PRICE_SHEET_COPY, INVITE_PAGE_COPY, KID_COPY, ME_EDIT_COPY, ME_LISTS_COPY, ME_TABS_COPY, MY_COACHES_COPY, ONBOARDING_COPY, PLAYERS_COPY, PUBLIC_EDIT_COPY, REMOVE_KID_COPY, USERNAME_COPY, CLAIMS_COPY, MARK_PAID_COPY, EVENT_COPY, CANT_MAKE_IT_COPY, CARD_TIMING_LABELS, COACH_LESSON_COPY, CONFIRM_COPY, FAMILY_LINK_COPY, HOLD_COPY, LESSON_FOR_COPY, LEVEL_FIELDS_COPY, ME_COPY, MINE_COPY, MONEY_PAGE_COPY, MOVE_COPY, PAY_COPY, PAY_METHOD_LABELS, TODO_LIST_COPY, TO_PAY_COPY } from '../../src/lib/format'
import { check, one, type Db, type Step } from './flows'
import type { Surface } from './surface'

interface Ctx { ui: Surface; db: Db; baseUrl: string }

const ALEX = 'alex@demo.vamoverse.app'
const MAYA = 'maya@demo.vamoverse.app'
const SARAH = 'sarah@demo.vamoverse.app'
const DAVE = 'dave@demo.vamoverse.app'
const SAM = 'sam@demo.vamoverse.app'

const HELPERS = `
const field = (label, root) => {
  const l = [...(root ? document.querySelector(root) : document).querySelectorAll('label')].find((x) => norm(x.innerText).startsWith(label));
  if (!l) throw new Error('No field labelled "' + label + '"');
  const el = l.control || l.querySelector('input,select,textarea') || document.getElementById(l.htmlFor);
  if (!el) throw new Error('No input for "' + label + '"');
  return el;
};
const pick = (label) => {
  const l = $$('label').find((x) => norm(x.innerText).startsWith(label));
  if (!l) throw new Error('No choice labelled "' + label + '"');
  const input = l.querySelector('input') || l.control;
  if (!input.checked) input.click();
  return true;
};
const hasButton = (label) => $$('button,a').some((b) => norm(b.innerText) === label && !b.disabled);
const exactCall = (name) => e2e.calls.filter((c) => c.url.split('?')[0].endsWith('/api/commands/' + name)).at(-1) || null;
`

const js = (body: string) => `${HELPERS}\n${body}`
const q = (value: unknown) => JSON.stringify(value)
const CLAIMS_TITLE = CLAIMS_COPY.title.split(' · ')[0]

function localDate(days: number, timeZone = 'America/Los_Angeles'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(Date.now() + days * 86_400_000))
}

async function devCookie(baseUrl: string, email: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/auth/dev`, { method: 'POST', headers: { 'content-type': 'application/json', origin: baseUrl }, body: JSON.stringify({ email }) })
  check(response.ok, `Dev sign-in for ${email} failed: ${response.status}`)
  return response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
}

async function waitCall(ui: Surface, name: string): Promise<{ status: number; body: string }> {
  return ui.waitFor<{ status: number; body: string }>(`the ${name} result`, js(`return exactCall(${q(name)})`))
}

async function tapWhenReady(ui: Surface, label: string): Promise<void> {
  await ui.waitFor(`the "${label}" button`, js(`return hasButton(${q(label)})`))
  await ui.run(`e2e.calls.length = 0; return tap(${q(label)})`)
}

async function fill(ui: Surface, label: string, value: string, root: string | null = null): Promise<void> {
  await ui.run(js(`setv(field(${q(label)}, ${q(root)}), ${q(value)}); return true`))
  await ui.waitFor(`${label} to hold its value`, js(`return field(${q(label)}, ${q(root)}).value === ${q(value)}`), { timeoutMs: 10_000 })
}

async function meGroups(ui: Surface): Promise<string[]> {
  await ui.goto('/me')
  return ui.waitFor<string[]>('the Me groups', `if (location.pathname !== '/me' || !$$('main h1').some((e) => norm(e.innerText) === ${q(ME_TABS_COPY.me)})) return null; const h = $$('main section').map((e) => e.getAttribute('aria-label')); return h.length >= 3 && h.every(Boolean) ? h : null`)
}

export function webJourneys({ ui, db, baseUrl }: Ctx): Step[] {
  const run = Date.now().toString(36)

  return [
    {
      name: 'Player reschedules a lesson to another open time',
      run: async () => {
        const candidates = (await db.query<{ id: string; sessionId: string; email: string }>(`
          SELECT b.id, b.session_id AS "sessionId", u.email FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email LIKE '%@demo.vamoverse.app' AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > now() + interval '30 hours'
          ORDER BY s.starts_at`)).rows
        const cookies = new Map<string, string>()
        let booking: { id: string; sessionId: string; email: string } | null = null
        for (const c of candidates) {
          if (!cookies.has(c.email)) cookies.set(c.email, await devCookie(baseUrl, c.email))
          const res = await fetch(`${baseUrl}/api/commands/bookings.moveTargets`, { method: 'POST', headers: { 'content-type': 'application/json', origin: baseUrl, cookie: cookies.get(c.email)! }, body: JSON.stringify({ bookingId: c.id }) })
          const body = await res.json() as { data?: { allowed: boolean; times: unknown[] } }
          if (body.data?.allowed && body.data.times.length) { booking = c; break }
        }
        check(booking, `None of ${candidates.length} confirmed bookings has another open time to move to`)
        await ui.signInAs(booking.email)
        await ui.goto(`/b/${booking.id}`)
        await tapWhenReady(ui, CANT_MAKE_IT_COPY.open)
        await tapWhenReady(ui, CANT_MAKE_IT_COPY.reschedule)
        const time = await ui.waitFor<string>('an open time', `const b = $$('ul button').find((x) => norm(x.innerText).includes(' · ')); return b ? norm(b.innerText) : null`)
        await ui.run(`$$('ul button').find((x) => norm(x.innerText).includes(' · ')).click(); return true`)
        await tapWhenReady(ui, CANT_MAKE_IT_COPY.save)
        const moved = await waitCall(ui, 'bookings.move')
        check(moved.status === 200, `bookings.move answered ${moved.status} ${moved.body}`)
        const after = await one<{ sessionId: string; status: string }>(db, `SELECT session_id AS "sessionId", status FROM bookings WHERE id = $1`, [booking.id])
        check(after.sessionId !== booking.sessionId && after.status === 'confirmed', `Booking did not move: ${JSON.stringify(after)}`)
        const left = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings WHERE id = $1 AND session_id = $2`, [booking.id, booking.sessionId])
        check(left.n === 0, 'The old spot is still taken')
        return `${booking.id} moved to ${time.split(' · ').slice(0, 2).join(' ')}`
      },
    },
    {
      name: 'After the free-cancel deadline the player only sees Message Alex',
      run: async () => {
        const booking = await one<{ id: string; sessionId: string }>(db, `
          SELECT b.id, b.session_id AS "sessionId" FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [MAYA])
        await db.query(`UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1`, [booking.sessionId])
        await ui.signInAs(MAYA)
        await ui.goto(`/b/${booking.id}`)
        await tapWhenReady(ui, CANT_MAKE_IT_COPY.open)
        await ui.waitFor('Message Alex', js(`return hasButton('Message Alex')`))
        const targets = await waitCall(ui, 'bookings.moveTargets')
        check(targets.status === 200 && targets.body.includes('"allowed":false'), `Expected allowed:false, got ${targets.body}`)
        const reschedule = await ui.run<boolean>(js(`return hasButton(${q(CANT_MAKE_IT_COPY.reschedule)})`))
        check(!reschedule, 'Reschedule is still offered after the deadline')
        return 'too late to switch; Message Alex offered'
      },
    },
    {
      name: 'Coach moves a lesson with a preview; the family taps OK',
      run: async () => {
        const target = await one<{ bookingId: string; sessionId: string; email: string; timezone: string }>(db, `
          SELECT b.id AS "bookingId", s.id AS "sessionId", u.email, pr.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id
          JOIN providers pr ON pr.id = s.provider_id JOIN users pu ON pu.id = pr.user_id JOIN users u ON u.id = b.booked_by_user_id
          WHERE pu.email = $1 AND u.email <> $2 AND u.email LIKE '%@demo.vamoverse.app' AND b.status = 'confirmed' AND s.status = 'scheduled'
            AND s.starts_at > now() + interval '48 hours' ORDER BY s.starts_at LIMIT 1`, [ALEX, MAYA])
        await ui.signInAs(ALEX)
        await ui.goto(`/sessions/${target.sessionId}`)
        await ui.waitFor('the Move form', `return !!$$('input[type=time]')[0]`)
        await ui.run(`setv($$('input[type=time]')[0], '05:30'); return true`)
        await ui.waitFor('the new time', `return $$('input[type=time]')[0].value === '05:30'`, { timeoutMs: 10_000 })
        await tapWhenReady(ui, COACH_LESSON_COPY.move)
        const preview = await waitCall(ui, 'sessions.movePreview')
        check(preview.status === 200, `movePreview answered ${preview.status} ${preview.body}`)
        const text = (JSON.parse(preview.body) as { data: { text: string } }).data.text
        await ui.waitFor('the preview text', `return text().includes(${q(text)})`)
        await tapWhenReady(ui, COACH_LESSON_COPY.save)
        const saved = await waitCall(ui, 'sessions.move')
        check(saved.status === 200, `sessions.move answered ${saved.status} ${saved.body}`)
        const session = await one<{ clock: string }>(db, `SELECT to_char(starts_at AT TIME ZONE $2, 'HH24:MI') AS clock FROM sessions WHERE id = $1`, [target.sessionId, target.timezone])
        check(session.clock === '05:30', `Session starts at ${session.clock}`)
        const asked = await one<{ movedAt: Date | null }>(db, `SELECT moved_at AS "movedAt" FROM bookings WHERE id = $1`, [target.bookingId])
        check(asked.movedAt, 'The booking was not marked as moved')

        await ui.signInAs(target.email)
        await ui.goto(`/b/${target.bookingId}`)
        await tapWhenReady(ui, MOVE_COPY.okLabel)
        const answer = await waitCall(ui, 'bookings.moveAnswer')
        check(answer.status === 200, `moveAnswer answered ${answer.status} ${answer.body}`)
        const answered = await one<{ at: Date | null }>(db, `SELECT move_answered_at AS at FROM bookings WHERE id = $1`, [target.bookingId])
        check(answered.at, 'move_answered_at is empty')
        await ui.waitFor('the OK card to go', js(`return !hasButton(${q(MOVE_COPY.okLabel)})`))
        return `${text} → OK from ${target.email.split('@')[0]}`
      },
    },
    {
      name: 'Coach cancels a whole day: lessons and the camp day',
      run: async () => {
        const day = await one<{ date: string }>(db, `
          SELECT d.date::text AS date FROM event_days d JOIN events e ON e.id = d.event_id JOIN event_hosts h ON h.event_id = e.id AND h.role = 'creator'
          JOIN users u ON u.id = h.user_id
          WHERE u.email = $1 AND d.status = 'scheduled' AND d.starts_at > now() ORDER BY d.starts_at LIMIT 1`, [ALEX])
        const provider = await one<{ id: string; timezone: string }>(db, `SELECT pr.id, pr.timezone FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = $1`, [ALEX])
        const sessionsThatDay = `SELECT count(*)::int AS n FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND (starts_at AT TIME ZONE $2)::date = $3::date`
        let lessons = (await one<{ n: number }>(db, sessionsThatDay, [provider.id, provider.timezone, day.date])).n
        if (!lessons) {
          const offering = await one<{ id: string }>(db, `SELECT id FROM offerings WHERE provider_id = $1 AND status = 'active' ORDER BY created_at LIMIT 1`, [provider.id])
          await db.query(`INSERT INTO sessions (id, offering_id, provider_id, starts_at, ends_at, capacity, price_cents, status)
            SELECT 'ses_e2e_${run}', o.id, o.provider_id, ($2::date + time '13:00') AT TIME ZONE $3, ($2::date + time '14:00') AT TIME ZONE $3, o.capacity, o.price_cents, 'scheduled'
            FROM offerings o WHERE o.id = $1`, [offering.id, day.date, provider.timezone])
          lessons = 1
        }
        await ui.signInAs(ALEX)
        await ui.goto(`/calendar?view=day&date=${day.date}`)
        await tapWhenReady(ui, COACH_LESSON_COPY.cancelDay)
        const preview = await waitCall(ui, 'day.cancelPreview')
        check(preview.status === 200, `cancelPreview answered ${preview.status} ${preview.body}`)
        const shown = (JSON.parse(preview.body) as { data: { text: string; campDays: number; lessons: number; items: { title: string; timeText: string; namesText: string }[] } }).data
        check(shown.campDays >= 1 && shown.lessons >= 1, `Preview should cover lessons and the camp day: ${preview.body}`)
        check(shown.items.length === shown.lessons + shown.campDays, `Preview lists ${shown.items.length} items for ${shown.lessons + shown.campDays}`)
        await ui.waitFor('the preview text', `return text().includes(${q(shown.text)})`)
        const unlisted = await ui.run<string[]>(`return ${q(shown.items.map((i) => `${i.title} ${i.timeText} · ${i.namesText}`))}.filter((line) => !text().includes(line))`)
        check(!unlisted.length, `Preview doesn't show ${unlisted.join(', ')}`)
        check(/\bfamil(y|ies)\b/.test(shown.text) && !/\bplayers?\b/.test(shown.text), `Preview counts people, not families: ${shown.text}`)
        await ui.run(`e2e.calls.length = 0; $$('button').filter((b) => norm(b.innerText) === ${q(COACH_LESSON_COPY.cancelDay)} && !b.disabled).at(-1).click(); return true`)
        const done = await waitCall(ui, 'day.cancel')
        check(done.status === 200, `day.cancel answered ${done.status} ${done.body}`)
        const left = await one<{ n: number }>(db, sessionsThatDay, [provider.id, provider.timezone, day.date])
        check(left.n === 0, `${left.n} lesson(s) still scheduled on ${day.date}`)
        const campLeft = await one<{ n: number }>(db, `
          SELECT count(*)::int AS n FROM event_days d JOIN event_hosts h ON h.event_id = d.event_id AND h.role = 'creator' JOIN users u ON u.id = h.user_id
          WHERE u.email = $1 AND d.date = $2::date AND d.status = 'scheduled'`, [ALEX, day.date])
        check(campLeft.n === 0, `${campLeft.n} camp day(s) still scheduled on ${day.date}`)
        return `${day.date}: ${shown.lessons} lesson(s) and ${shown.campDays} camp day(s) cancelled`
      },
    },
    {
      name: 'Player backs out of card checkout, sees the hold and lets it go',
      run: async () => {
        const session = await one<{ id: string }>(db, `
          SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id
          WHERE s.status = 'scheduled' AND s.starts_at > now() + interval '2 hours' AND o.kind = 'hitting' AND 'card' = ANY(o.pay_methods) AND o.card_timing = 'at_booking'
            AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id) ORDER BY s.starts_at LIMIT 1`)
        await ui.signInAs(MAYA)
        await ui.goto(`/s/${session.id}`)
        await ui.waitFor('the Book and pay button', `return text().includes('Book and pay')`)
        const checkout = await ui.tapAndWait('Book and pay', 'the checkout page')
        check(checkout.startsWith('/dev/simulate'), `Expected the checkout page, got ${checkout}`)
        const held = await one<{ id: string; status: string }>(db, `SELECT b.id, b.status FROM bookings b JOIN users u ON u.id = b.booked_by_user_id WHERE b.session_id = $1 AND u.email = $2`, [session.id, MAYA])
        check(held.status === 'held', `Booking is ${held.status}, expected held`)
        await ui.goto(`/pay/return?status=cancelled&to=${encodeURIComponent(`/b/${held.id}`)}`)
        await ui.waitFor('the held note', js(`return location.search.includes('checkout=cancelled') && hasButton(${q(HOLD_COPY.letGo)}) && hasButton(${q(HOLD_COPY.payNow)})`))
        await tapWhenReady(ui, HOLD_COPY.letGo)
        const letGo = await waitCall(ui, 'checkout.letGo')
        check(letGo.status === 200, `letGo answered ${letGo.status} ${letGo.body}`)
        const after = await one<{ status: string; hold: Date | null }>(db, `SELECT status, hold_expires_at AS hold FROM bookings WHERE id = $1`, [held.id])
        check(after.status !== 'held' && !after.hold, `Spot still held: ${JSON.stringify(after)}`)
        const open = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status IN ('held','confirmed','offered','invited','requested')`, [session.id])
        check(open.n === 0, 'The spot is not free')
        return `${held.id}: ${after.status}, spot free`
      },
    },
    {
      name: 'Coach marks All came after a lesson',
      run: async () => {
        const session = await one<{ id: string }>(db, `
          SELECT s.id FROM sessions s JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND s.status = 'scheduled' AND s.starts_at > now() + interval '2 hours'
            AND EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status = 'confirmed')
          ORDER BY s.starts_at DESC LIMIT 1`, [ALEX])
        const confirmed = (await db.query<{ id: string }>(`SELECT id FROM bookings WHERE session_id = $1 AND status = 'confirmed'`, [session.id])).rows.map((r) => r.id)
        await db.query(`UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`, [session.id])
        await ui.signInAs(ALEX)
        await ui.goto(`/sessions/${session.id}`)
        await tapWhenReady(ui, TODO_LIST_COPY.allCame)
        const marked = await waitCall(ui, 'attendance.everyoneCame')
        check(marked.status === 200, `everyoneCame answered ${marked.status} ${marked.body}`)
        const rows = (await db.query<{ status: string }>(`SELECT status FROM bookings WHERE id = ANY($1)`, [confirmed])).rows
        check(rows.length === confirmed.length && rows.length > 0 && rows.every((r) => r.status === 'attended'), `Not everyone booked is marked attended: ${JSON.stringify(rows)}`)
        return `${rows.length} marked attended`
      },
    },
    {
      name: 'Coach admits someone from the waitlist with an in-page confirm',
      run: async () => {
        const session = await one<{ id: string; methods: string[] }>(db, `
          SELECT s.id, o.pay_methods AS methods FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND o.kind = 'group' AND o.audience <> 'juniors' AND s.status = 'scheduled' AND s.starts_at > now() + interval '48 hours'
            AND NOT EXISTS (SELECT 1 FROM bookings b JOIN users bu ON bu.id = b.booked_by_user_id WHERE b.session_id = s.id AND bu.email IN ($2, $3))
          ORDER BY s.starts_at LIMIT 1`, [ALEX, MAYA, SARAH])
        const method = ['cash', 'venmo', 'zelle', 'card'].find((m) => session.methods.includes(m)) ?? null
        const seats = `SELECT count(*)::int AS n FROM bookings b WHERE b.session_id = $1 AND b.status IN ('confirmed','held','offered','invited')`
        if ((await one<{ n: number }>(db, seats, [session.id])).n === 0) {
          const sarah = await one<{ id: string }>(db, `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [SARAH])
          const filled = await fetch(`${baseUrl}/api/commands/bookings.create`, { method: 'POST', headers: { 'content-type': 'application/json', origin: baseUrl, cookie: await devCookie(baseUrl, SARAH) }, body: JSON.stringify({ sessionId: session.id, playerIds: [sarah.id], useCredit: false, method, requestId: `e2e-${run}-fill` }) })
          check(filled.ok, `Sarah could not book: ${filled.status} ${await filled.text()}`)
        }
        await db.query(`UPDATE sessions SET capacity = (${seats}) WHERE id = $1`, [session.id])
        const maya = await one<{ id: string }>(db, `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [MAYA])
        const mayaCookie = await devCookie(baseUrl, MAYA)
        const booked = await fetch(`${baseUrl}/api/commands/bookings.create`, { method: 'POST', headers: { 'content-type': 'application/json', origin: baseUrl, cookie: mayaCookie }, body: JSON.stringify({ sessionId: session.id, playerIds: [maya.id], useCredit: false, method, requestId: `e2e-${run}-waitlist` }) })
        check(booked.ok, `Maya could not join the waitlist: ${booked.status} ${await booked.text()}`)
        const waiting = await one<{ id: string; status: string }>(db, `SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2`, [session.id, maya.id])
        check(waiting.status === 'waitlisted', `Maya is ${waiting.status}, expected waitlisted`)
        const alexCookie = await devCookie(baseUrl, ALEX)
        const roster = await (await fetch(`${baseUrl}/api/commands/sessions.roster`, { method: 'POST', headers: { 'content-type': 'application/json', origin: baseUrl, cookie: alexCookie }, body: JSON.stringify({ sessionId: session.id }) })).json() as { data: { bookingId: string; admitLabel: string | null; admitConfirm: string | null }[] }
        const entry = roster.data.find((r) => r.bookingId === waiting.id)
        check(entry?.admitLabel, `No admit button for Maya: ${JSON.stringify(entry)}`)
        await ui.signInAs(ALEX)
        await ui.goto(`/sessions/${session.id}`)
        await tapWhenReady(ui, entry.admitLabel)
        await ui.waitFor('the in-page confirm', `return !!document.querySelector('[role=dialog]') && text().includes(${q(entry.admitConfirm ?? entry.admitLabel)})`)
        await ui.run(`$$('[role=dialog] button').find((b) => norm(b.innerText) === ${q(CONFIRM_COPY.confirm)}).click(); return true`)
        const admitted = await waitCall(ui, 'bookings.admit')
        check(admitted.status === 200, `bookings.admit answered ${admitted.status} ${admitted.body}`)
        const after = await one<{ status: string }>(db, `SELECT status FROM bookings WHERE id = $1`, [waiting.id])
        check(after.status !== 'waitlisted', `Maya is still waitlisted`)
        const message = (JSON.parse(admitted.body) as { data: { message: string } }).data.message
        await ui.waitFor('the server message', `return toasts().some((t) => t.includes(${q(message.slice(0, 20))}))`, { timeoutMs: 15_000 })
        return `Maya ${after.status}: ${message}`
      },
    },
    {
      name: 'Parent adds a child from a camp page and comes back with the child ticked',
      run: async () => {
        const camp = await one<{ id: string }>(db, `SELECT e.id FROM events e WHERE e.kind = 'camp' AND e.status = 'published' ORDER BY e.created_at LIMIT 1`)
        const name = `Zoe ${run}`
        await ui.signInAs(DAVE)
        await ui.goto(`/e/${camp.id}`)
        await ui.waitFor('the Add them in Family link', js(`return hasButton(${q(FAMILY_LINK_COPY.addInFamily)})`))
        const family = await ui.tapAndWait(FAMILY_LINK_COPY.addInFamily, 'the Family page')
        check(family.startsWith('/settings/family?next='), `Expected /settings/family?next=…, got ${family}`)
        await fill(ui, 'Junior’s name', name, '#add')
        await fill(ui, 'Birth date', '2015-04-02', '#add')
        const tier = await ui.run<string>(js(`return [...field(${q(LEVEL_FIELDS_COPY.kidLevel)}, '#add').options].find((o) => norm(o.textContent) === 'Green ball').value`))
        await fill(ui, LEVEL_FIELDS_COPY.kidLevel, tier, '#add')
        await ui.run(js(`pick('I’m Zoe’s parent'); return true`))
        await ui.waitFor('the consent tick', js(`const l = $$('label').find((x) => norm(x.innerText).startsWith('I’m Zoe’s parent')); return !!l && (l.querySelector('input') || l.control).checked`), { timeoutMs: 10_000 })
        const back = await ui.tapAndWait('Add junior', 'the camp page')
        const kid = await one<{ id: string }>(db, `SELECT p.id FROM players p JOIN users u ON u.id = p.guardian_user_id WHERE u.email = $1 AND p.display_name = $2`, [DAVE, name])
        check(back.startsWith(`/e/${camp.id}`) && back.includes(kid.id), `Expected /e/${camp.id}?players=${kid.id}, got ${back}`)
        await ui.waitFor('the child ticked', js(`const l = $$('label').find((x) => norm(x.innerText).startsWith(${q(name)})); return !!l && (l.querySelector('input') || l.control).checked`))
        return `${name} added and ticked`
      },
    },
    {
      name: 'Coach adds a lesson For a student, and the student gets the invite',
      run: async () => {
        const maya = await one<{ id: string }>(db, `SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [MAYA])
        const title = `For Maya ${run}`
        await ui.signInAs(ALEX)
        await ui.goto('/offerings/new?kind=private')
        await ui.waitFor('the For picker', js(`return !!field(${q(LESSON_FOR_COPY.label)})`))
        await fill(ui, 'Title', title)
        await ui.waitFor('one time by default', js(`const l = $$('label').find((x) => norm(x.innerText) === ${q(LESSON_FOR_COPY.repeatWeekly)}); return !!l && !(l.querySelector('input') || l.control).checked`), { timeoutMs: 10_000 })
        await fill(ui, 'Date', localDate(12))
        await ui.run(`setv($$('input[type=time]')[0], '05:00'); return true`)
        await ui.waitFor('the start time', `return $$('input[type=time]')[0].value === '05:00'`, { timeoutMs: 10_000 })
        await fill(ui, LESSON_FOR_COPY.label, maya.id)
        const page = await ui.tapAndWait('Publish', 'the new lesson')
        check(page.startsWith('/sessions/') || page.startsWith('/offerings/'), `Expected the lesson page, got ${page}`)
        const invite = await one<{ status: string; visibility: string }>(db, `
          SELECT b.status, o.visibility FROM offerings o JOIN bookings b ON b.offering_id = o.id WHERE o.title = $1 AND b.player_id = $2`, [title, maya.id])
        check(invite.status === 'invited' && invite.visibility === 'invite', `Expected an invite-only lesson with Maya invited: ${JSON.stringify(invite)}`)
        await ui.signInAs(MAYA)
        await ui.goto('/calendar')
        await ui.waitFor('the invite on Maya’s calendar', `return text().includes(${q(title)})`)
        return `${title}: Maya invited`
      },
    },
    {
      name: 'Change password signs out the other session',
      run: async () => {
        const other = await devCookie(baseUrl, MAYA)
        const before = await fetch(`${baseUrl}/me`, { headers: { cookie: other }, redirect: 'manual' })
        check(before.status === 200, `The other session could not open /me (${before.status})`)
        const started = new Date()
        await ui.signInAs(MAYA)
        await ui.goto('/settings/account')
        await ui.waitFor('the password fields', js(`return !!field(${q(ACCOUNT_COPY.currentPassword)})`))
        await fill(ui, ACCOUNT_COPY.currentPassword, 'vamoverse-dev')
        await fill(ui, ACCOUNT_COPY.newPassword, `new-pass-${run}`)
        await tapWhenReady(ui, ACCOUNT_COPY.savePassword)
        const saved = await waitCall(ui, 'account.setPassword')
        check(saved.status === 200, `setPassword answered ${saved.status} ${saved.body}`)
        await ui.waitFor('the confirmation', `return text().includes(${q(ACCOUNT_COPY.passwordChanged)})`)
        const row = await one<{ setAt: Date }>(db, `SELECT password_set_at AS "setAt" FROM users WHERE email = $1`, [MAYA])
        check(new Date(row.setAt).getTime() >= started.getTime() - 5000, 'password_set_at did not change')
        const after = await fetch(`${baseUrl}/me`, { headers: { cookie: other }, redirect: 'manual' })
        check(after.status >= 300 && after.status < 400 && (after.headers.get('location') ?? '').includes('/login'), `The other session still works (${after.status})`)
        await ui.goto('/me')
        return 'other session sent to /login; this one kept'
      },
    },
    {
      name: 'Removing the email says Saved on the page and turns email updates off',
      run: async () => {
        const maya = await one<{ id: string }>(db, `SELECT id FROM users WHERE email = $1`, [MAYA])
        await db.query(`UPDATE users SET notify_email = true WHERE id = $1`, [maya.id])
        await ui.signInAs(MAYA)
        await ui.goto('/settings/account')
        await ui.waitFor('the email field', js(`return !!field(${q(ACCOUNT_COPY.emailLabel)}, '#account')`))
        check(await ui.run<boolean>(`return text().includes(${q(ACCOUNT_COPY.emailHint)})`), 'The email hint is missing while there is an email')
        await fill(ui, ACCOUNT_COPY.emailLabel, '', '#account')
        await ui.waitFor('the email hint to go', `return !text().includes(${q(ACCOUNT_COPY.emailHint)})`)
        await ui.run(`e2e.calls.length = 0; $$('#account button').find((b) => norm(b.innerText) === 'Save').click(); return true`)
        const saved = await waitCall(ui, 'account.update')
        check(saved.status === 200, `account.update answered ${saved.status} ${saved.body}`)
        await ui.waitFor('Saved on the page', `return $$('#account [role=status]').some((e) => norm(e.innerText) === ${q(COACH_LESSON_COPY.saved)})`)
        await ui.waitFor('the add-email line in Notifications', `return text().includes(${q(ACCOUNT_COPY.addEmailForEmails)})`)
        const row = await one<{ email: string | null; notifyEmail: boolean }>(db, `SELECT email, notify_email AS "notifyEmail" FROM users WHERE id = $1`, [maya.id])
        await db.query(`UPDATE users SET email = $2 WHERE id = $1`, [maya.id, MAYA])
        check(row.email === null && row.notifyEmail === false, `Email ${row.email}, updates ${row.notifyEmail}`)
        return 'Saved shown inline; email removed; email updates off'
      },
    },
    {
      name: 'After I sent it, the lesson page says Waiting for Alex once',
      run: async () => {
        const b = await one<{ id: string; method: 'venmo' | 'zelle' }>(db, `
          SELECT b.id, b.pay_method AS method FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND b.payment_status = 'due' AND b.pay_method IN ('venmo','zelle') AND b.sent_at IS NULL AND s.starts_at > now()
          ORDER BY s.starts_at LIMIT 1`, [DAVE])
        await ui.signInAs(DAVE)
        await ui.goto(`/b/${b.id}`)
        const labels = [PAY_COPY.sentButton, PAY_COPY.sentWith.replace('{method}', PAY_METHOD_LABELS[b.method])]
        await ui.waitFor('the I sent it button', `return $$('button').some((x) => ${q(labels)}.includes(norm(x.innerText)) && !x.disabled)`)
        await ui.run(`e2e.calls.length = 0; $$('button').find((x) => ${q(labels)}.includes(norm(x.innerText))).click(); return true`)
        const sent = await waitCall(ui, 'bookings.markSent')
        check(sent.status === 200, `markSent answered ${sent.status} ${sent.body}`)
        const told = PAY_COPY.sentNote.split('{coach}')[0]
        await ui.waitFor('the waiting line', `return text().includes(${q(`${told}Alex `)})`)
        const counts = await ui.run<{ told: number; full: number }>(`const t = text(); return { told: t.split(${q(told)}).length - 1, full: t.split('Alex Rivera to confirm').length - 1 }`)
        check(counts.told === 1, `"${told}…" shows ${counts.told} times`)
        check(counts.full === 0, 'The waiting line still uses the full name')
        await ui.goto('/money')
        const waitingStart = TO_PAY_COPY.waitingConfirm.split('{coach}')[0]
        const row = await ui.waitFor<{ text: string; buttons: number; heading: string; amount: boolean }>('the waiting row in You pay', `
          const li = $$('#you-pay li').find((x) => norm(x.innerText).includes(${q(waitingStart)})); if (!li) return null;
          const h = li.closest('ul').previousElementSibling;
          return { text: norm(li.innerText), buttons: li.querySelectorAll('button').length, heading: h ? norm(h.innerText) : '', amount: !!li.querySelector('.shrink-0') }`)
        check(row.buttons === 0 && !row.amount && !/Pay (by|[A-Z][a-z]+ (by|in))/.test(row.text), `Waiting row offers a way to pay: ${row.text}`)
        check(row.heading === MONEY_PAGE_COPY.waitingFor.replace('{coach}', 'Alex') || row.heading === MONEY_PAGE_COPY.waitingSeveral, `Waiting row heading: "${row.heading}"`)
        return `${b.method} claim: "You told Alex…" shows once, first name only; You pay: ${row.heading} › ${row.text}`
      },
    },
    {
      name: 'Camp rows on the parent Calendar carry no bill',
      run: async () => {
        const owed = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM event_registrations r JOIN users u ON u.id = r.booked_by_user_id WHERE u.email = $1 AND r.status = 'confirmed' AND r.payment_status IN ('due','failed')`, [DAVE])
        check(owed.n > 0, 'Dave has no unpaid camp sign-up to look at')
        await ui.signInAs(DAVE)
        await ui.goto('/calendar')
        const rows = await ui.waitFor<string[]>('the camp rows', `const r = $$('main a[href^="/r/"]').map((a) => norm(a.innerText)); return r.length ? r : null`)
        const billed = rows.filter((r) => r.includes(MINE_COPY.notPaid.replace('{amount}', '').trim()) || /Pay [A-Z]/.test(r))
        check(!billed.length, `Rows still carry the bill: ${billed.join(' | ')}`)
        check(rows.some((r) => r.includes(MINE_COPY.signedUp)), `No row says ${MINE_COPY.signedUp}: ${rows.join(' | ')}`)
        return `${rows.length} camp row(s), ${owed.n} unpaid, none show the bill`
      },
    },
    {
      name: 'To do pay cards show their detail line',
      run: async () => {
        await ui.signInAs(MAYA)
        await ui.goto('/calendar')
        const prefix = TODO_LIST_COPY.pay.split('{amount}')[0]
        const cards = await ui.waitFor<{ text: string; detail: string | null }[]>('the pay cards', `const c = $$('main li').map((li) => ({ text: norm(li.querySelector('a .font-medium')?.innerText || ''), detail: li.querySelector('a .text-xs')?.innerText || null })).filter((c) => c.text.startsWith(${q(prefix)})); return c.length ? c : null`)
        const bare = cards.filter((c) => !c.detail)
        check(!bare.length, `Pay cards without a detail line: ${bare.map((c) => c.text).join(' | ')}`)
        const failed = cards.filter((c) => c.detail === TODO_LIST_COPY.cardFailed).length
        await ui.goto('/money')
        const rows = await ui.waitFor<string[]>('the You pay rows', `const r = $$('#you-pay li').map((li) => norm(li.innerText)); return r.length ? r : null`)
        const failedRows = rows.filter((r) => r.includes(TODO_LIST_COPY.cardFailed)).length
        check(failedRows === failed, `To do has ${failed} card(s) that didn’t go through, You pay shows ${failedRows}`)
        return `${cards.map((c) => `${c.text} — ${c.detail}`).join(' | ')}; You pay names ${failedRows} failed card(s)`
      },
    },
    {
      name: 'On a private slot the picked way is listed first and the header doesn’t say card',
      run: async () => {
        const slot = await one<{ id: string; hour: number }>(db, `
          SELECT s.id, extract(hour FROM s.starts_at AT TIME ZONE o.timezone)::int AS hour FROM sessions s JOIN offerings o ON o.id = s.offering_id
          JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND o.kind = 'private' AND o.audience IN ('all','adults') AND o.card_timing = 'after_session' AND 'card' = ANY(o.pay_methods) AND 'venmo' = ANY(o.pay_methods)
            AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day'
            AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.session_id = s.id AND b.status IN ('confirmed','held','offered','invited','requested'))
          ORDER BY (extract(hour FROM s.starts_at AT TIME ZONE o.timezone) = 16) DESC, s.starts_at LIMIT 1`, [ALEX])
        await ui.signInAs(DAVE)
        await ui.goto(`/s/${slot.id}`)
        const picker = await ui.waitFor<{ labels: string[]; checked: number; outside: string; ticked: number }>('the pay picker', `
          const radios = $$('input[name="pay-method"]');
          if (radios.length < 2) return null;
          const m = document.querySelector('main').cloneNode(true);
          m.querySelectorAll('fieldset').forEach((f) => f.remove());
          return { labels: radios.map((r) => norm(r.closest('label').innerText)), checked: radios.findIndex((r) => r.checked), outside: norm(m.innerText), ticked: $$('input[type=checkbox]').filter((c) => c.checked && c.closest('fieldset')).length }`)
        check(picker.checked === 0, `Picked option is #${picker.checked + 1}: ${picker.labels.join(' | ')}`)
        check(picker.ticked === 0, `${picker.ticked} player(s) ticked before Dave chose`)
        const cardPicked = picker.labels[0].startsWith(PAY_METHOD_LABELS.card)
        check(cardPicked || !picker.outside.includes(CARD_TIMING_LABELS.after_session), `The slot header says "${CARD_TIMING_LABELS.after_session}" with ${picker.labels[0]} picked`)
        const ways = picker.labels.map((l) => (Object.values(PAY_METHOD_LABELS) as string[]).find((w) => l.startsWith(w))).join(', ')
        check(picker.outside.includes(`· ${ways}`), `The price line doesn’t list "${ways}" in the picker’s order`)
        return `${slot.hour}:00 slot: ${picker.labels.join(' | ')}; nobody ticked; price line "${ways}"; header has no card line`
      },
    },
    {
      name: 'The camp page shows the ways to pay, and Edit changes them',
      run: async () => {
        const camp = await one<{ id: string; methods: string[] }>(db, `
          SELECT e.id, e.pay_methods AS methods FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.role = 'creator' JOIN users u ON u.id = h.user_id
          WHERE u.email = $1 AND e.kind = 'camp' AND e.status = 'published' AND cardinality(e.pay_methods) > 0 ORDER BY e.created_at LIMIT 1`, [ALEX])
        const ways = (camp.methods as (keyof typeof PAY_METHOD_LABELS)[]).map((m) => PAY_METHOD_LABELS[m]).join(', ')
        await ui.signInAs(ALEX)
        await ui.goto(`/events/${camp.id}`)
        await ui.waitFor(`"${ways}" on the camp page`, `return text().includes(${q(ways)})`)
        await ui.goto(`/events/${camp.id}/edit`)
        const boxes = await ui.waitFor<{ label: string; checked: boolean; disabled: boolean }[]>('the pay checkboxes', `
          const head = $$('div').find((d) => norm(d.innerText) === 'How players can pay' && d.children.length === 0);
          if (!head) return null;
          const box = (l) => l.control || l.querySelector('input') || document.getElementById(l.htmlFor);
          return [...head.parentElement.querySelectorAll('label')].filter((l) => box(l)?.type === 'checkbox').map((l) => ({ label: norm(l.innerText).split(' ')[0], checked: box(l).checked, disabled: box(l).disabled }))`)
        const checked = boxes.filter((b) => b.checked).map((b) => b.label).join(', ')
        check(checked === ways, `Edit shows ${checked} but the camp takes ${ways}`)
        const flip = boxes.find((b) => !b.disabled && b.label !== PAY_METHOD_LABELS.card && boxes.filter((x) => x.checked).length > (b.checked ? 1 : 0))
        check(Boolean(flip), `No way to change: ${JSON.stringify(boxes)}`)
        await ui.run(js(`const l = $$('label').find((x) => norm(x.innerText).startsWith(${q(flip!.label)}) && (x.control || x.querySelector('input'))?.type === 'checkbox'); (l.control || l.querySelector('input')).click(); return true`))
        await ui.run(`e2e.calls.length = 0; $$('button').find((b) => norm(b.innerText) === 'Save changes').click(); return true`)
        const saved = await waitCall(ui, 'events.update')
        check(saved.status === 200, `events.update answered ${saved.status} ${saved.body}`)
        const after = await one<{ methods: string[] }>(db, `SELECT pay_methods AS methods FROM events WHERE id = $1`, [camp.id])
        const flipped = (Object.entries(PAY_METHOD_LABELS).find(([, v]) => v === flip!.label) ?? [''])[0]
        check(after.methods.includes(flipped) !== flip!.checked, `${flip!.label} is still ${flip!.checked ? 'on' : 'off'}: ${after.methods.join(', ')}`)
        await db.query(`UPDATE events SET pay_methods = $2 WHERE id = $1`, [camp.id, camp.methods])
        await ui.waitFor('the camp page after Save', `return location.pathname === ${q(`/events/${camp.id}`)} && document.readyState === 'complete' && !!document.querySelector('main h1')`, { timeoutMs: 30_000 })
        await ui.goto(`/events/${camp.id}/edit`)
        await ui.waitFor('the Cancel link', `return $$('a').some((a) => norm(a.innerText) === 'Cancel')`)
        await ui.run(`$$('a').find((a) => norm(a.innerText) === 'Cancel').click(); return true`)
        await ui.waitFor('the camp page after Cancel', `return location.pathname === ${q(`/events/${camp.id}`)}`)
        return `camp takes ${ways}; Edit showed the same; turning ${flip!.label} ${flip!.checked ? 'off' : 'on'} saved; Cancel goes back to the camp`
      },
    },
    {
      name: 'Mark paid and Cancel day open above the tab bar',
      run: async () => {
        const tabTop = `document.querySelector('nav.fixed').getBoundingClientRect().top`
        await ui.signInAs(ALEX)
        await ui.goto('/money')
        await ui.waitFor('a Mark paid button', `return $$('button').some((b) => norm(b.innerText) === ${q(PAY_COPY.markPaidButton)})`)
        await ui.run(`$$('button').filter((b) => norm(b.innerText) === ${q(PAY_COPY.markPaidButton)}).at(-1).click(); return true`)
        const markPaid = await ui.waitFor<{ bottom: number; tab: number }>('Cancel above the tab bar', `
          const c = $$('button').find((b) => norm(b.innerText) === 'Cancel'); if (!c) return null;
          const r = { bottom: c.getBoundingClientRect().bottom, tab: ${tabTop} }; return r.bottom <= r.tab ? r : null`, { timeoutMs: 10_000 })
        const offered = await ui.run<string[]>(`const c = $$('button').find((b) => norm(b.innerText) === 'Cancel'); return [...c.parentElement.querySelectorAll('button')].map((b) => norm(b.innerText)).filter((t) => t !== 'Cancel')`)
        const canonical = (Object.values(PAY_METHOD_LABELS) as string[]).filter((w) => offered.includes(w))
        check(offered.join(', ') === canonical.join(', '), `Mark paid offers ${offered.join(', ')}, not in the lesson’s order ${canonical.join(', ')}`)
        const session = await one<{ id: string }>(db, `
          SELECT s.id FROM sessions s JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND s.status = 'scheduled' AND s.starts_at > now() + interval '1 day' ORDER BY s.starts_at LIMIT 1`, [ALEX])
        await ui.goto(`/sessions/${session.id}`)
        await tapWhenReady(ui, COACH_LESSON_COPY.cancelDay)
        await waitCall(ui, 'day.cancelPreview')
        const cancelDay = await ui.waitFor<{ bottom: number; tab: number }>('Back above the tab bar', `
          const c = $$('button').filter((b) => norm(b.innerText) === ${q(COACH_LESSON_COPY.back)}).at(-1); if (!c) return null;
          const r = { bottom: c.getBoundingClientRect().bottom, tab: ${tabTop} }; return r.bottom <= r.tab ? r : null`, { timeoutMs: 10_000 })
        return `Mark paid Cancel ends at ${Math.round(markPaid.bottom)} and Cancel day Back at ${Math.round(cancelDay.bottom)}; tab bar starts at ${Math.round(markPaid.tab)}`
      },
    },
    {
      name: 'Not yet is the one label, and Money shows the server’s toast',
      run: async () => {
        await ui.signInAs(ALEX)
        await ui.goto('/money')
        await ui.waitFor(`a ${PAY_COPY.notReceivedButton} button`, `return $$('button').some((b) => norm(b.innerText) === ${q(PAY_COPY.notReceivedButton)})`)
        check(!(await ui.run<boolean>(`return text().includes('Didn’t get it')`)), 'Money still says Didn’t get it')
        const claimRows = await ui.run<string[][]>(`return $$('#claims li').map((li) => [...li.querySelectorAll('button')].map((b) => norm(b.innerText)))`)
        check(claimRows.length > 0, 'No claim rows on Money')
        const wrong = claimRows.filter((b) => !b.includes(TODO_LIST_COPY.gotIt) || b.includes(PAY_COPY.markPaidButton))
        check(!wrong.length, `Claim rows without ${TODO_LIST_COPY.gotIt}: ${JSON.stringify(wrong)}`)
        await ui.run(`e2e.calls.length = 0; $$('button').find((b) => norm(b.innerText) === ${q(PAY_COPY.notReceivedButton)}).click(); return true`)
        await ui.waitFor('the in-page confirm', `return !!document.querySelector('[role=dialog]')`)
        const yes = await ui.run<string>(`return norm(document.querySelector('[role=dialog] button').innerText)`)
        check(yes === PAY_COPY.notReceivedButton, `The confirm button says ${yes}`)
        await ui.run(`document.querySelector('[role=dialog] button').click(); return true`)
        const answer = await ui.waitFor<{ status: number; body: string }>('the notReceived result', js(`return exactCall('orders.notReceived') || exactCall('bookings.notReceived') || exactCall('events.notReceived')`))
        check(answer.status === 200, `notReceived answered ${answer.status} ${answer.body}`)
        const told = PAY_COPY.notReceivedDone.split('{player}')[0]
        const toast = await ui.waitFor<string>('the We told toast', `return toasts().find((t) => t.startsWith(${q(told)})) || null`)
        return `toast: ${toast}`
      },
    },
    {
      name: 'Not yet on the lesson roster and camp sign-ups shows the server’s toast',
      run: async () => {
        const notYet = async (path: string, command: string): Promise<string> => {
          await ui.goto(path)
          await ui.waitFor(`a ${PAY_COPY.notReceivedButton} button`, `return $$('button').some((b) => norm(b.innerText) === ${q(PAY_COPY.notReceivedButton)})`)
          check(await ui.run<boolean>(`return $$('button').some((b) => norm(b.innerText) === ${q(MARK_PAID_COPY.gotIt)})`), `No ${MARK_PAID_COPY.gotIt} button next to Not yet on ${path}`)
          await ui.run(`e2e.calls.length = 0; $$('button').find((b) => norm(b.innerText) === ${q(PAY_COPY.notReceivedButton)}).click(); return true`)
          await ui.waitFor('the in-page confirm', `return !!document.querySelector('[role=dialog]')`)
          await ui.run(`document.querySelector('[role=dialog] button').click(); return true`)
          const answer = await waitCall(ui, command)
          check(answer.status === 200, `${command} answered ${answer.status} ${answer.body}`)
          const told = PAY_COPY.notReceivedDone.split('{player}')[0]
          return ui.waitFor<string>('the We told toast', `return toasts().find((t) => t.startsWith(${q(told)})) || null`)
        }
        const lesson = await one<{ id: string; sessionId: string; booker: string }>(db, `
          SELECT b.id, b.session_id AS "sessionId", (SELECT x.email FROM users x WHERE x.id = b.booked_by_user_id) AS booker FROM bookings b JOIN sessions s ON s.id = b.session_id JOIN providers pr ON pr.id = b.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND b.payment_status = 'due' AND b.pay_method IN ('venmo','zelle') AND b.sent_at IS NULL AND s.starts_at > now()
          ORDER BY s.starts_at LIMIT 1`, [ALEX])
        await db.query(`UPDATE bookings SET sent_method = pay_method, sent_at = now(), sent_cents = price_cents WHERE id = $1`, [lesson.id])
        const camp = await one<{ id: string; eventId: string }>(db, `
          SELECT r.id, r.event_id AS "eventId" FROM event_registrations r JOIN events e ON e.id = r.event_id JOIN event_hosts h ON h.event_id = e.id AND h.role = 'creator' JOIN users u ON u.id = h.user_id
          WHERE u.email = $1 AND r.status = 'confirmed' AND r.payment_status = 'due' AND r.pay_method IN ('venmo','zelle') AND r.sent_at IS NULL ORDER BY r.created_at LIMIT 1`, [ALEX])
        await db.query(`UPDATE event_registrations SET sent_method = pay_method, sent_at = now(), sent_cents = COALESCE(balance_due_cents, price_cents) WHERE id = $1`, [camp.id])
        await ui.signInAs(ALEX)
        const roster = await notYet(`/sessions/${lesson.sessionId}`, 'bookings.notReceived')
        const signups = await notYet(`/events/${camp.eventId}?tab=signups`, 'events.notReceived')
        const note = TO_PAY_COPY.notArrived.replace('{coach}', 'Alex')
        await ui.signInAs(lesson.booker)
        await ui.goto('/money')
        await ui.waitFor(`"${note}" in You pay`, `return $$('#you-pay li').some((li) => norm(li.innerText).includes(${q(note)}))`)
        await ui.goto('/calendar')
        await ui.waitFor(`"${note}" on the To do card`, `return $$('main li').some((li) => norm(li.innerText).includes(${q(note)}))`)
        return `roster: "${roster}"; camp sign-ups: "${signups}"; both had ${MARK_PAID_COPY.gotIt}; ${lesson.booker.split('@')[0]} sees "${note}" in You pay and To do`
      },
    },
    {
      name: 'Mark paid on the student page offers the server’s ways',
      run: async () => {
        const student = await one<{ playerId: string }>(db, `
          SELECT c.player_id AS "playerId" FROM clients c JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id JOIN players p ON p.id = c.player_id JOIN users m ON m.id = p.user_id
          WHERE u.email = $1 AND m.email = $2 AND c.status = 'active' LIMIT 1`, [ALEX, MAYA])
        await ui.signInAs(ALEX)
        await ui.goto(`/crew/${student.playerId}`)
        await ui.waitFor('a Mark paid button', `return $$('button').some((b) => norm(b.innerText) === ${q(PAY_COPY.markPaidButton)})`)
        await ui.run(`$$('button').find((b) => norm(b.innerText) === ${q(PAY_COPY.markPaidButton)}).click(); return true`)
        const offered = await ui.waitFor<string[]>('the ways', `const c = $$('button').find((b) => norm(b.innerText) === 'Cancel'); if (!c) return null; return [...c.parentElement.querySelectorAll('button')].map((b) => norm(b.innerText)).filter((t) => t !== 'Cancel')`)
        check(offered.length > 0 && offered.every((w) => (Object.values(PAY_METHOD_LABELS) as string[]).includes(w)), `Mark paid offers ${offered.join(', ')}`)
        return `Maya's page offers ${offered.join(', ')}`
      },
    },
    {
      name: 'Every page ends above the tab bar',
      run: async () => {
        const student = await one<{ playerId: string }>(db, `SELECT c.player_id AS "playerId" FROM clients c JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id WHERE u.email = $1 AND c.status = 'active' LIMIT 1`, [ALEX])
        const session = await one<{ id: string }>(db, `SELECT s.id FROM sessions s JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id WHERE u.email = $1 AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [ALEX])
        await ui.signInAs(ALEX)
        const seen: string[] = []
        for (const path of [`/crew/${student.playerId}`, '/money', '/calendar', `/sessions/${session.id}`, '/me', '/lessons', '/students', '/invite', '/me/public-page']) {
          await ui.goto(path)
          await ui.waitFor(`${path} to load`, `return document.querySelector('main') && document.querySelector('nav.fixed') ? true : null`)
          const r = await ui.waitFor<{ last: number; tab: number; label: string }>(`${path} scrolled to the end`, `
            window.scrollTo(0, document.documentElement.scrollHeight);
            const tab = document.querySelector('nav.fixed').getBoundingClientRect().top;
            const all = [...document.querySelectorAll('main button, main a, main input, main select, main textarea')].filter((e) => e.getClientRects().length);
            const last = all.reduce((m, e) => (e.getBoundingClientRect().bottom > m.getBoundingClientRect().bottom ? e : m), all[0]);
            if (!last) return null;
            return { last: last.getBoundingClientRect().bottom, tab, label: norm(last.innerText || last.getAttribute('aria-label') || last.tagName).slice(0, 30) }`)
          check(r.last <= r.tab, `${path}: "${r.label}" ends at ${Math.round(r.last)}, under the tab bar at ${Math.round(r.tab)}`)
          seen.push(`${path.split('/')[1]} ${Math.round(r.tab - r.last)}pt`)
        }
        return `space above the tab bar at the end: ${seen.join(', ')}`
      },
    },
    {
      name: 'Week → Day opens the day in view, and Money says To confirm',
      run: async () => {
        await ui.signInAs(ALEX)
        const today = localDate(0)
        const dayHref = `const a = $$('a').find((x) => norm(x.innerText) === 'Day'); return a ? new URL(a.href).searchParams.get('date') : null`
        await ui.goto(`/calendar?view=week&date=${localDate(14)}`)
        const later = await ui.waitFor<string>('the Day link', dayHref)
        const first = localDate(14)
        const weekday = new Date(`${first}T12:00:00Z`).getUTCDay()
        const sunday = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(new Date(Date.parse(`${first}T12:00:00Z`) - weekday * 86_400_000))
        check(later === sunday, `Week of ${first}: Day opens ${later}, not ${sunday}`)
        const sameWeek = [1, 2, 3, 4, 5, 6, -1, -2, -3, -4, -5, -6].map((n) => localDate(n)).find((d) => {
          const w = new Date(`${today}T12:00:00Z`).getUTCDay()
          const start = Date.parse(`${today}T12:00:00Z`) - w * 86_400_000
          const t = Date.parse(`${d}T12:00:00Z`)
          return t >= start && t < start + 7 * 86_400_000
        })
        if (sameWeek) {
          await ui.goto(`/calendar?view=week&date=${sameWeek}`)
          const now = await ui.waitFor<string>('the Day link', dayHref)
          check(now === today, `This week (from ${sameWeek}): Day opens ${now}, not today ${today}`)
        }
        await ui.goto('/money')
        await ui.waitFor('the claims heading', `return text().includes(${q(CLAIMS_TITLE)})`)
        return `week of ${first} → Day ${later}; this week → Day ${today}; Money: "${CLAIMS_TITLE}…"`
      },
    },
    {
      name: 'Joining a coach from their page says client list',
      run: async () => {
        const coach = await one<{ slug: string; providerId: string; code: string }>(db, `SELECT pr.slug, pr.id AS "providerId", pr.invite_code AS code FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = $1`, [ALEX])
        await db.query(`DELETE FROM clients WHERE provider_id = $1 AND player_id = (SELECT p.id FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = $2)`, [coach.providerId, SAM])
        await ui.signInAs(SAM)
        await ui.goto(`/p/${coach.slug}?invite=${coach.code}`)
        const label = MY_COACHES_COPY.join.replace('{coach}', 'Alex')
        await tapWhenReady(ui, label)
        const joined = await waitCall(ui, 'clients.join')
        check(joined.status === 200, `clients.join answered ${joined.status} ${joined.body}`)
        const toast = MY_COACHES_COPY.joined.replace('{coach}', 'Alex')
        await ui.waitFor(`"${toast}"`, `return toasts().includes(${q(toast)})`)
        check(!(await ui.run<boolean>(`return /students/i.test(text())`)), 'The coach page still says students')
        return `"${label}" → "${toast}"`
      },
    },
    {
      name: 'Tournament sign-ups show each age on Dec 31',
      run: async () => {
        const match = await one<{ id: string }>(db, `
          SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.role = 'creator' JOIN users u ON u.id = h.user_id
          WHERE u.email = $1 AND e.kind = 'match' AND EXISTS (SELECT 1 FROM event_registrations r JOIN players p ON p.id = r.player_id WHERE r.event_id = e.id AND p.birth_date IS NOT NULL)
          ORDER BY e.created_at LIMIT 1`, [ALEX])
        await ui.signInAs(ALEX)
        await ui.goto(`/events/${match.id}?tab=signups`)
        const suffix = EVENT_COPY.ageOnDec31.replace('{age}', '')
        const ages = await ui.waitFor<string[]>('ages on Dec 31', `const m = text().match(new RegExp('\\\\d+' + ${q(suffix)}, 'g')); return m && m.length ? m : null`)
        return ages.join(' | ')
      },
    },
    {
      name: 'Me shows Family only to parents, and Add child to everyone',
      run: async () => {
        const seen: string[] = []
        for (const email of [ALEX, DAVE, SAM]) {
          const parent = Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM players p JOIN users u ON u.id = p.guardian_user_id WHERE u.email = $1 AND p.removed_at IS NULL`, [email])).rows[0].n) > 0
          const expected = [...(parent ? [ME_COPY.family] : []), ME_COPY.moneyGroup, ME_COPY.coaching, ME_COPY.settings]
          await ui.signInAs(email)
          const groups = await meGroups(ui)
          check(JSON.stringify(groups) === JSON.stringify(expected), `${email}: groups ${JSON.stringify(groups)}`)
          const headings = await ui.run<string[]>(`return $$('main h2').map((e) => norm(e.innerText))`)
          check(JSON.stringify(headings) === JSON.stringify([...(parent ? [ME_COPY.family] : []), ME_COPY.settings]), `${email}: headings ${JSON.stringify(headings)}`)
          const moneyRow = await ui.run<string>(`const s = [...document.querySelectorAll('main section')].find((x) => x.getAttribute('aria-label') === ${q(ME_COPY.moneyGroup)}); return norm(s.querySelector('li').innerText)`)
          check(moneyRow.startsWith(ME_COPY.money) && moneyRow.length > ME_COPY.money.length, `${email}: Money row reads "${moneyRow}"`)
          const addChild = await ui.run<boolean>(`return $$('main a').some((a) => norm(a.innerText) === ${q(ME_COPY.addChild)})`)
          check(addChild, `${email}: Add child missing`)
          seen.push(`${email.split('@')[0]} ${groups.length}`)
        }
        const kids = (await db.query<{ name: string }>(`SELECT p.display_name AS name FROM players p JOIN users u ON u.id = p.guardian_user_id WHERE u.email = $1 AND p.removed_at IS NULL`, [DAVE])).rows
        await ui.signInAs(DAVE)
        await meGroups(ui)
        const missing = await ui.run<string[]>(`return ${q(kids.map((k) => k.name))}.filter((n) => !text().includes(n))`)
        check(!missing.length, `Dave's Family is missing ${missing.join(', ')}`)
        await ui.signInAs(SAM)
        await meGroups(ui)
        const startRow = await ui.run<boolean>(`return text().includes(${q(ME_COPY.startCoaching)})`)
        check(!startRow, 'Sam is a hitter but Me offers to start coaching')
        return `${seen.join(', ')} groups; Dave's ${kids.length} kids listed`
      },
    },
    {
      name: 'Everyone gets Calendar · Chat · Find · Me, with no Students tab',
      run: async () => {
        const want = [ME_TABS_COPY.calendar, ME_TABS_COPY.chat, ME_TABS_COPY.find, ME_TABS_COPY.me]
        const seen: string[] = []
        for (const email of [ALEX, MAYA, DAVE, SAM]) {
          await ui.signInAs(email)
          await ui.goto('/me')
          const tabs = await ui.waitFor<string[]>('the tab bar', `const n = document.querySelector('nav.fixed'); return n ? [...n.querySelectorAll('a')].map((a) => norm(a.innerText).replace(/\\s*\\d+$/, '')) : null`)
          check(JSON.stringify(tabs) === JSON.stringify(want), `${email}: tabs ${JSON.stringify(tabs)}`)
          const current = await ui.run<string>(`return norm(document.querySelector('nav.fixed a[aria-current=page]')?.innerText || '')`)
          check(current.startsWith(ME_TABS_COPY.me), `${email}: Me isn't the lit tab on /me ("${current}")`)
          seen.push(email.split('@')[0])
        }
        return `${seen.join(', ')}: ${want.join(' · ')}`
      },
    },
    {
      name: 'Coach Me: Lessons with camps in Current and Past, Students split and searchable by @username',
      run: async () => {
        const coachRows = [ME_COPY.lessons, ME_COPY.students.split(' · ')[0], ME_COPY.packages, ME_COPY.prices, ME_COPY.cancelRules]
        await ui.signInAs(ALEX)
        await ui.goto('/me')
        const rows = await ui.waitFor<string[]>('the Coaching rows', `const s = $$('main section').find((x) => x.getAttribute('aria-label') === ${q(ME_COPY.coaching)}); return s ? [...s.querySelectorAll('li')].map((li) => norm(li.innerText)) : null`)
        check(JSON.stringify(rows.map((r) => r.split(' · ')[0])) === JSON.stringify(coachRows), `Coaching rows ${JSON.stringify(rows)}`)
        const n = Number(rows[1].split(' · ')[1])
        check(n > 0, `Students row says "${rows[1]}"`)
        await ui.run(`$$('main a').find((a) => norm(a.innerText) === ${q(ME_COPY.lessons)}).click(); return true`)
        await ui.waitFor('the Lessons page', `return location.pathname === '/lessons' && $$('main h2').some((h) => norm(h.innerText) === ${q(ME_LISTS_COPY.current)}) ? true : null`)
        const camp = await one<{ title: string }>(db, `SELECT e.title FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN users u ON u.id = h.user_id WHERE u.email = $1 AND e.status = 'published' AND EXISTS (SELECT 1 FROM event_days d WHERE d.event_id = e.id AND d.ends_at > now()) LIMIT 1`, [ALEX])
        const lesson = await ui.run<{ current: string[]; hasCamp: boolean; campHref: string | null }>(`
          const sec = $$('main section').find((x) => x.getAttribute('aria-label') === ${q(ME_LISTS_COPY.current)});
          const items = sec ? [...sec.querySelectorAll('li a')] : [];
          const c = items.find((a) => norm(a.innerText).startsWith(${q(camp.title)}));
          return { current: items.map((a) => norm(a.innerText).slice(0, 40)), hasCamp: !!c, campHref: c ? new URL(c.href).pathname : null }`)
        check(lesson.hasCamp, `"${camp.title}" isn't in Current: ${lesson.current.join(' | ')}`)
        check(Boolean(lesson.campHref?.startsWith('/events/')), `The camp row opens ${lesson.campHref}`)
        const lineCounts = await ui.run<number[]>(`return [...document.querySelectorAll('main li a')].map((a) => a.querySelectorAll('span.block.truncate').length)`)
        check(lineCounts.every((c) => c >= 2), `Some Lessons rows lack the price or cancel line: ${lineCounts.join(',')}`)
        const add = await ui.run<boolean>(js(`return hasButton(${q(ME_LISTS_COPY.addLesson)})`))
        check(add, 'No Add a lesson on Lessons')
        await ui.goto('/students')
        await ui.waitFor('the Students page', `return $$('main h1').some((h) => norm(h.innerText) === ${q(ME_LISTS_COPY.students)}) ? true : null`)
        const lists = await ui.run<{ current: number; past: number }>(`const c = (t) => { const s = $$('main section').find((x) => x.getAttribute('aria-label') === t); return s ? s.querySelectorAll('li').length : 0 }; return { current: c(${q(ME_LISTS_COPY.current)}), past: c(${q(ME_LISTS_COPY.past)}) }`)
        check(lists.current + lists.past === n, `Students lists ${lists.current} + ${lists.past}, Me says ${n}`)
        const maya = await one<{ username: string }>(db, `SELECT username FROM users WHERE email = $1`, [MAYA])
        await ui.run(js(`setv(document.getElementById('people-search'), ${q('@' + maya.username.slice(0, 4))}); return true`))
        const hits = await ui.waitFor<string[]>('the @ search', `const t = $$('main li').map((li) => norm(li.innerText)); return t.length && t.length < ${n} ? t : null`)
        check(hits.some((h) => h.includes('Maya Chen')), `@${maya.username.slice(0, 4)} found ${hits.join(' | ')}`)
        await ui.run(js(`setv(document.getElementById('people-search'), 'zzzz'); return true`))
        await ui.waitFor('No one by that name', `return text().includes(${q(ME_LISTS_COPY.noMatch)})`)
        return `Coaching: ${rows.join(', ')}; Lessons current has "${camp.title}" → ${lesson.campHref}; Students ${lists.current} current + ${lists.past} past; @${maya.username.slice(0, 4)} → ${hits.length}`
      },
    },
    {
      name: 'Hitter Me: Paid hitting and Players · N',
      run: async () => {
        await ui.signInAs(SAM)
        await ui.goto('/me')
        const rows = await ui.waitFor<string[]>('the Coaching rows', `const s = $$('main section').find((x) => x.getAttribute('aria-label') === ${q(ME_COPY.coaching)}); return s ? [...s.querySelectorAll('li')].map((li) => norm(li.innerText)) : null`)
        check(rows[0] === ME_COPY.hitting && rows[1].startsWith(ME_COPY.players.split(' · ')[0] + ' · '), `Sam's rows ${JSON.stringify(rows)}`)
        check(!rows.includes(ME_COPY.lessons), 'Sam sees Lessons')
        await ui.goto('/hitting')
        await ui.waitFor('Paid hitting', js(`return $$('main h1').some((h) => norm(h.innerText) === ${q(ME_COPY.hitting)}) && hasButton(${q(ME_LISTS_COPY.addHitting)}) ? true : null`))
        await ui.goto('/students')
        await ui.waitFor('Players', `return $$('main h1').some((h) => norm(h.innerText) === ${q(ME_LISTS_COPY.players)}) ? true : null`)
        return rows.join(', ')
      },
    },
    {
      name: 'Name and @username change from Me, with the server’s taken and reserved messages',
      run: async () => {
        const before = await one<{ name: string; username: string }>(db, `SELECT display_name AS name, username FROM users WHERE email = $1`, [SARAH])
        const taken = await one<{ username: string }>(db, `SELECT username FROM users WHERE email = $1`, [ALEX])
        await ui.signInAs(SARAH)
        await ui.goto('/me')
        const open = async () => {
          const nameButton = `[...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === ${q(ME_EDIT_COPY.editLabel)})`
          await ui.waitFor('the name button', `return !!${nameButton}`)
          await ui.run(`${nameButton}.click(); return true`)
          await ui.waitFor('the Edit sheet', `return !!document.querySelector('[role=dialog]')`)
        }
        const save = async () => {
          await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(ME_EDIT_COPY.save)}).click(); return true`)
          return waitCall(ui, 'account.update')
        }
        const errorText = () => ui.waitFor<string>('the inline error', `const e = document.querySelector('[role=dialog] [role=alert]'); return e ? norm(e.innerText) : null`)
        await open()
        await fill(ui, ME_EDIT_COPY.username, taken.username, '[role=dialog]')
        await save()
        const takenMsg = await errorText()
        const takenText = USERNAME_COPY.taken.replace('{username}', taken.username)
        check(takenMsg === takenText, `taken says "${takenMsg}"`)
        await fill(ui, ME_EDIT_COPY.username, 'admin', '[role=dialog]')
        await save()
        const reservedMsg = await ui.waitFor<string>('the reserved error', `const e = document.querySelector('[role=dialog] [role=alert]'); const t = e ? norm(e.innerText) : ''; return t && t !== ${q(takenText)} ? t : null`)
        check(reservedMsg === USERNAME_COPY.reserved, `reserved says "${reservedMsg}"`)
        await fill(ui, ME_EDIT_COPY.username, 'a b', '[role=dialog]')
        await save()
        const badMsg = await ui.waitFor<string>('the format error', `const e = document.querySelector('[role=dialog] [role=alert]'); const t = e ? norm(e.innerText) : ''; return t && t !== ${q(USERNAME_COPY.reserved)} ? t : null`)
        check(badMsg === USERNAME_COPY.invalid, `bad format says "${badMsg}"`)
        const fresh = `sarah_${run}`.slice(0, 20)
        await fill(ui, ME_EDIT_COPY.name, 'Sarah P Patel', '[role=dialog]')
        await fill(ui, ME_EDIT_COPY.username, fresh, '[role=dialog]')
        const ok = await save()
        check(ok.status === 200, `account.update answered ${ok.status} ${ok.body}`)
        await ui.waitFor('Saved on Me', `return !document.querySelector('[role=dialog]') && text().includes('Sarah P Patel') && text().includes(${q('@' + fresh)}) ? true : null`)
        const after = await one<{ name: string; username: string }>(db, `SELECT display_name AS name, username FROM users WHERE email = $1`, [SARAH])
        check(after.name === 'Sarah P Patel' && after.username === fresh, `saved as ${after.name} @${after.username}`)
        await open()
        await fill(ui, ME_EDIT_COPY.name, before.name, '[role=dialog]')
        await fill(ui, ME_EDIT_COPY.username, before.username, '[role=dialog]')
        await save()
        await ui.waitFor('restored', `return !document.querySelector('[role=dialog]') && text().includes(${q('@' + before.username)}) ? true : null`)
        return `taken: "${takenMsg}"; reserved: "${reservedMsg}"; bad: "${badMsg}"; saved Sarah P Patel @${fresh}, then back to ${before.name} @${before.username}`
      },
    },
    {
      name: 'Who can find me shows the server’s value and changes it',
      run: async () => {
        await ui.signInAs(MAYA)
        await ui.goto('/me')
        const rowText = `const b = $$('main button').find((x) => norm(x.innerText).startsWith(${q(PLAYERS_COPY.findVisibility)})); return b ? norm(b.innerText).slice(${PLAYERS_COPY.findVisibility.length}).trim() : null`
        const first = await ui.waitFor<string>('the Who can find me row', rowText)
        const settings = await ui.run<string>(`const s = $$('main section').find((x) => x.getAttribute('aria-label') === ${q(ME_COPY.settings)}); return norm(s.querySelector('li').innerText)`)
        check(settings.startsWith(PLAYERS_COPY.findVisibility), `First Settings row is "${settings}"`)
        const before = await one<{ v: string | null }>(db, `SELECT find_visibility AS v FROM users WHERE email = $1`, [MAYA])
        await ui.run(`$$('main button').find((x) => norm(x.innerText).startsWith(${q(PLAYERS_COPY.findVisibility)})).click(); return true`)
        const options = await ui.waitFor<string[]>('the three levels', `const d = document.querySelector('[role=dialog]'); return d ? [...d.querySelectorAll('[role=radio]')].map((b) => norm(b.innerText)) : null`)
        check(JSON.stringify(options) === JSON.stringify([PLAYERS_COPY.visibility.everyone, PLAYERS_COPY.visibility.connections, PLAYERS_COPY.visibility.none]), `levels ${JSON.stringify(options)}`)
        const target = first === PLAYERS_COPY.visibility.none ? 'everyone' : 'none'
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] [role=radio]')].find((b) => norm(b.innerText) === ${q(PLAYERS_COPY.visibility[target])}).click(); return true`)
        await ui.waitFor('the toast', `return toasts().includes(${q(ME_EDIT_COPY.findMeDone[target])})`)
        const now = await ui.waitFor<string>('the new value', `const t = (() => { ${rowText} })(); return t === ${q(PLAYERS_COPY.visibility[target])} ? t : null`)
        const saved = await one<{ v: string }>(db, `SELECT find_visibility AS v FROM users WHERE email = $1`, [MAYA])
        check(saved.v === target, `find_visibility is ${saved.v}`)
        await db.query(`UPDATE users SET find_visibility = $2 WHERE email = $1`, [MAYA, before.v])
        return `was "${first}", picked "${now}" → "${ME_EDIT_COPY.findMeDone[target]}"`
      },
    },
    {
      name: 'Public page → Edit holds bio, where you teach and certifications',
      run: async () => {
        await ui.signInAs(ALEX)
        await ui.goto('/me')
        await ui.waitFor('Public page', js(`return hasButton(${q(ME_COPY.publicPage)})`))
        await ui.run(`window.__e2eLeaving = location.href; $$('main a').find((a) => norm(a.innerText) === ${q(ME_COPY.publicPage)}).click(); return true`)
        await ui.waitForNewPage('the public page')
        await ui.waitFor('Edit', js(`return hasButton(${q(PUBLIC_EDIT_COPY.edit)})`))
        const view = await ui.run<{ path: string; lit: string; back: boolean; editTop: number; nameTop: number }>(`
          const edit = [...document.querySelectorAll('main a')].find((a) => norm(a.innerText) === ${q(PUBLIC_EDIT_COPY.edit)});
          return { path: location.pathname, lit: norm(document.querySelector('nav.fixed a[aria-current=page]')?.innerText || ''),
            back: [...document.querySelectorAll('main a')].some((a) => new URL(a.href).pathname === '/me' && norm(a.innerText) === ${q(ME_TABS_COPY.me)}),
            editTop: edit.getBoundingClientRect().top, nameTop: document.querySelector('main h1').getBoundingClientRect().top }`)
        check(view.path === '/me/public', `Public page opened ${view.path}`)
        check(view.lit.startsWith(ME_TABS_COPY.me), `The lit tab on the public page is "${view.lit}"`)
        check(view.back && view.editTop < view.nameTop, `Back to Me ${view.back}, Edit at ${Math.round(view.editTop)} vs name at ${Math.round(view.nameTop)}`)
        await ui.run(`window.__e2eLeaving = location.href; $$('a').find((a) => norm(a.innerText) === ${q(PUBLIC_EDIT_COPY.edit)}).click(); return true`)
        await ui.waitForNewPage('the edit page')
        const heads = await ui.waitFor<string[]>('the sections', `const h = [...document.querySelectorAll('main section')].map((e) => e.getAttribute('aria-label') || norm(e.querySelector('h2')?.innerText || '')); return h.length >= 3 ? h : null`)
        check(JSON.stringify(heads) === JSON.stringify([PUBLIC_EDIT_COPY.bio, PUBLIC_EDIT_COPY.where, PUBLIC_EDIT_COPY.certifications]), `sections ${JSON.stringify(heads)}`)
        const bioLabels = await ui.run<number>(`return [...document.querySelectorAll('main label, main h2')].filter((e) => norm(e.innerText) === ${q(PUBLIC_EDIT_COPY.bio)}).length`)
        check(bioLabels === 1, `"${PUBLIC_EDIT_COPY.bio}" shows ${bioLabels} times`)
        const inSettings = await ui.run<boolean>(`return location.pathname.startsWith('/settings')`)
        check(!inSettings, 'The edit page opened inside Settings')
        const bio = `Coaching juniors and adults ${run}`
        await fill(ui, PUBLIC_EDIT_COPY.bio, bio)
        await tapWhenReady(ui, PUBLIC_EDIT_COPY.save)
        await ui.waitFor('the saved toast', `return toasts().includes(${q(PUBLIC_EDIT_COPY.saved)})`)
        const coach = await one<{ slug: string; bio: string }>(db, `SELECT pr.slug, pr.bio FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = $1`, [ALEX])
        check(coach.bio === bio, `bio saved as "${coach.bio}"`)
        await ui.goto(`/p/${coach.slug}`)
        await ui.waitFor('the new bio on the page', `return text().includes(${q(bio)})`)
        await ui.goto('/settings/business')
        await ui.waitFor('business settings', `return !!document.querySelector('main form')`)
        const left = await ui.run<string[]>(`return ['About you', 'Your courts', 'Certifications', 'Show me in Find'].filter((t) => text().includes(t))`)
        check(!left.length, `Business settings still has ${left.join(', ')}`)
        const backs: string[] = []
        for (const path of ['/settings/business', '/settings/account', '/settings/calendar', '/money', '/lessons', '/students', '/me/public-page']) {
          await ui.goto(path)
          const page = await ui.waitFor<{ strip: boolean; back: boolean }>(`${path} to load`, `const m = document.querySelector('main'); if (!m || !m.innerText.trim()) return null; return { strip: !!document.querySelector('nav[aria-label="Section"]'), back: [...m.querySelectorAll('a')].some((a) => new URL(a.href).pathname === '/me' && norm(a.innerText) === ${q(ME_TABS_COPY.me)}) }`)
          check(!page.strip, `${path} still has the old Settings tab strip`)
          check(page.back, `${path} has no back link to Me`)
          backs.push(path)
        }
        return `edit page: ${heads.join(', ')}; bio saved and shown; business settings no longer has bio, courts, certifications or Show me in Find; no tab strip and a back link to Me on ${backs.length} pages`
      },
    },
    {
      name: 'Removing a kid: refused while booked, then removed when nothing is coming up',
      run: async () => {
        const booked = await one<{ id: string; name: string }>(db, `
          SELECT p.id, p.display_name AS name FROM players p JOIN users u ON u.id = p.guardian_user_id
          WHERE u.email = $1 AND p.removed_at IS NULL AND EXISTS (SELECT 1 FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.player_id = p.id AND s.starts_at > now() AND b.status = 'confirmed')
          LIMIT 1`, [DAVE])
        const kid = `Tess ${run}`
        const cookie = await devCookie(baseUrl, DAVE)
        const added = await fetch(`${baseUrl}/api/commands/family.addJunior`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: baseUrl }, body: JSON.stringify({ displayName: kid, birthDate: '2016-04-04', guardianConsent: true, level: { tier: 'green_ball' } }) })
        check(added.ok, `family.addJunior answered ${added.status}`)
        const tess = await one<{ id: string }>(db, `SELECT p.id FROM players p WHERE p.display_name = $1`, [kid])
        await ui.signInAs(DAVE)
        await ui.goto(`/settings/family#${booked.id}`)
        const removeIn = (id: string) => `const s = document.getElementById(${q('')} + ${JSON.stringify(id)}); const b = s && [...s.querySelectorAll('button')].find((x) => norm(x.innerText) === ${q(REMOVE_KID_COPY.remove)}); if (!b) return null; e2e.calls.length = 0; b.click(); return true`
        await ui.waitFor(`Remove for ${booked.name}`, removeIn(booked.id))
        const first = booked.name.split(' ')[0]
        const title = KID_COPY.cantRemoveTitle.replace('{name}', first)
        const why = new RegExp(`^${first} has (1 booking|\\d+ bookings) coming up\\. Cancel (it|them) first\\.$`)
        const shown = await ui.waitFor<{ title: string; body: string }>('the refusal', `const d = document.querySelector('[role=dialog]'); if (!d) return null; return { title: norm(d.querySelector('h2')?.innerText || ''), body: norm(d.querySelector('p')?.innerText || '') }`)
        check(shown.title === title && why.test(shown.body), `refusal reads "${shown.title}" / "${shown.body}"`)
        check(!(await ui.run<boolean>(js(`return !!exactCall('family.removeJunior')`))), 'The refusal called the server')
        await ui.run(`[...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(REMOVE_KID_COPY.ok)}).click(); return true`)
        await ui.waitFor(`Remove for ${kid}`, removeIn(tess.id))
        await ui.waitFor('the confirm', `return !!document.querySelector('[role=dialog]')`)
        await ui.run(`[...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(REMOVE_KID_COPY.remove)}).click(); return true`)
        const gone = await waitCall(ui, 'family.removeJunior')
        check(gone.status === 200, `removing ${kid} answered ${gone.status} ${gone.body}`)
        await ui.waitFor('the removed toast', `return toasts().includes(${q(REMOVE_KID_COPY.removed.replace('{name}', 'Tess'))})`)
        await ui.goto('/me')
        await ui.waitFor('Me without Tess', `return text().includes(${q(ME_COPY.family)}) && !text().includes(${q(kid)}) ? true : null`)
        return `${booked.name}: "${shown.title}" / "${shown.body}" with no server call; ${kid}: confirm, removed and gone from Me`
      },
    },
    {
      name: 'Sign-up suggests an @username and keeps it',
      run: async () => {
        const email = `pat-${run}@demo.vamoverse.app`
        await ui.signInAs(email)
        await ui.goto('/onboarding')
        await ui.waitFor('the setup page', `return $$('label').some((l) => norm(l.innerText).startsWith(${q(ONBOARDING_COPY.nameLabel)}))`)
        await fill(ui, ONBOARDING_COPY.nameLabel, 'Pat Rivera')
        const suggested = await ui.waitFor<string>('the suggestion', `const v = document.getElementById('onboarding-username')?.value; return v && v.toLowerCase().startsWith('patrivera') ? v : null`)
        await ui.run(js(`pick(${q(ONBOARDING_COPY.adult)}); pick(${q(ONBOARDING_COPY.hitting)}); return true`))
        const taken = await one<{ username: string }>(db, `SELECT username FROM users WHERE email = $1`, [ALEX])
        await ui.run(js(`setv(document.getElementById('onboarding-username'), ${q(taken.username)}); return true`))
        await ui.run(`window.scrollTo(0, document.documentElement.scrollHeight); e2e.calls.length = 0; [...document.querySelectorAll('button')].find((b) => norm(b.innerText) === ${q(ONBOARDING_COPY.continue)}).click(); return true`)
        const refused = await waitCall(ui, 'onboarding.complete')
        check(refused.status === 409, `a taken username answered ${refused.status}`)
        const shown = await ui.waitFor<{ text: string; top: number; bottom: number; vh: number; afterField: boolean }>('the username error in view', `
          const e = document.querySelector('form [role=alert]'); if (!e) return null;
          const r = e.getBoundingClientRect(); const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
          const field = document.getElementById('onboarding-username');
          if (r.top < 0 || r.bottom > vh) return null;
          return { text: norm(e.innerText), top: r.top, bottom: r.bottom, vh, afterField: !!(field.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) }`)
        check(shown.text === USERNAME_COPY.taken.replace('{username}', taken.username) && shown.afterField, `error "${shown.text}" (under the field: ${shown.afterField})`)
        await ui.run(js(`setv(document.getElementById('onboarding-username'), ${q(suggested)}); return true`))
        await ui.run(`e2e.calls.length = 0; window.__e2eLeaving = location.href; $$('button').find((b) => norm(b.innerText) === ${q(ONBOARDING_COPY.continue)}).click(); return true`)
        const done = await waitCall(ui, 'onboarding.complete')
        check(done.status === 200, `onboarding.complete answered ${done.status} ${done.body}`)
        const saved = await one<{ username: string }>(db, `SELECT username FROM users WHERE email = $1`, [email])
        check(saved.username === suggested, `saved @${saved.username}, suggested @${suggested}`)
        return `"Pat Rivera" → suggested @${suggested}, saved @${saved.username}`
      },
    },
    {
      name: 'Coach Chat has Invite: link, QR and Not joined yet',
      run: async () => {
        await ui.signInAs(ALEX)
        await ui.goto('/messages')
        await ui.waitFor('Chat with Invite', js(`return $$('main h1').some((h) => norm(h.innerText) === ${q(ME_TABS_COPY.chat)}) && hasButton(${q(INVITE_PAGE_COPY.title)}) ? true : null`))
        await ui.run(`window.__e2eLeaving = location.href; $$('main a').find((a) => norm(a.innerText) === ${q(INVITE_PAGE_COPY.title)}).click(); return true`)
        await ui.waitForNewPage('the Invite page')
        const page = await ui.waitFor<{ link: string; qr: boolean; byPhone: boolean }>('the invite pieces', `const m = document.querySelector('main'); if (!m) return null; return { link: norm(m.querySelector('p')?.innerText || ''), qr: !!m.querySelector('[role=img] svg'), byPhone: !!document.getElementById('invite-phone-0') }`)
        check(page.link.includes('/p/') && page.qr && page.byPhone, `invite page ${JSON.stringify(page)}`)
        const send = async () => {
          await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(INVITE_PAGE_COPY.send)} && !b.disabled).click(); return true`)
          return waitCall(ui, 'invites.text')
        }
        const inputs = await ui.run<string[]>(`return [...document.querySelectorAll('main form input')].map((i) => i.placeholder)`)
        check(JSON.stringify(inputs) === JSON.stringify([INVITE_PAGE_COPY.phone]), `Invite by phone inputs: ${JSON.stringify(inputs)}`)
        await ui.run(js(`setv(document.getElementById('invite-phone-0'), '12'); return true`))
        const bad = await send()
        check(bad.status === 400, `a bad number answered ${bad.status}`)
        const badShown = await ui.waitFor<string>('the row error', `const e = document.querySelector('main form [role=alert]'); return e ? norm(e.innerText) : null`)
        check(badShown === PHONE_INVITE_COPY.badPhoneNoName, `bad number says "${badShown}"`)
        const shown = '(510) 555-0199'
        await ui.run(js(`setv(document.getElementById('invite-phone-0'), ${q(shown)}); return true`))
        const ok = await send()
        check(ok.status === 200, `invites.text answered ${ok.status} ${ok.body}`)
        const toast = await ui.waitFor<string>('the sent toast', `const t = toasts(); return t.find((x) => x.startsWith('Invite')) || null`)
        const notJoined = await ui.waitFor<string>('Not joined yet', `const s = $$('main section').find((x) => (x.getAttribute('aria-label') || '').startsWith(${q(INVITE_PAGE_COPY.notJoined.split(' · ')[0])})); return s && norm(s.innerText).includes(${q(shown)}) ? s.getAttribute('aria-label') : null`)
        const rowOf = `[...document.querySelectorAll('main section li')].find((li) => norm(li.innerText).startsWith(${q(shown)}))`
        const row = await ui.waitFor<{ text: string; sizes: number[]; labels: string[]; footer: boolean }>('the invited row', `const li = ${rowOf}; if (!li) return null; const b = [...li.querySelectorAll('button')]; return { text: norm(li.innerText), sizes: b.map((x) => Math.min(x.getBoundingClientRect().height, x.getBoundingClientRect().width)), labels: b.map((x) => norm(x.innerText)), footer: /Tap Text or Email/.test(text()) }`)
        check(row.text.includes(INVITE_PAGE_COPY.invitedToday), `the row reads "${row.text}"`)
        check(JSON.stringify(row.labels) === JSON.stringify([INVITE_PAGE_COPY.resend, INVITE_PAGE_COPY.remove]), `row buttons ${JSON.stringify(row.labels)}`)
        check(row.sizes.every((n) => n >= 44), `row targets ${row.sizes.map(Math.round).join(', ')}pt`)
        check(!row.footer, 'The old Tap Text or Email footer is on the Invite page')
        await ui.run(`e2e.calls.length = 0; [...${rowOf}.querySelectorAll('button')].find((b) => norm(b.innerText) === ${q(INVITE_PAGE_COPY.resend)}).click(); return true`)
        const resent = await waitCall(ui, 'invites.text')
        check(resent.status === 200, `Resend answered ${resent.status}`)
        await ui.waitFor('the resend toast', `return toasts().filter((x) => x.startsWith('Invite')).length > 0`)
        return `link ${page.link}; QR shown; phone only; bad number: "${badShown}"; then "${toast}" and "${notJoined}" lists ${shown} · ${INVITE_PAGE_COPY.invitedToday} with Resend and Remove (${row.sizes.map(Math.round).join('/')}pt); Resend sent`
      },
    },
    {
      name: 'A private lesson row opens a price sheet; Prices and Cancel rules are short pages',
      run: async () => {
        const lesson = await one<{ id: string; title: string; price: number; minutes: number }>(db, `
          SELECT o.id, o.title, o.price_cents AS price, o.duration_minutes AS minutes FROM offerings o JOIN providers pr ON pr.id = o.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND o.kind = 'private' AND o.status = 'active' AND EXISTS (SELECT 1 FROM sessions s WHERE s.offering_id = o.id AND s.status = 'scheduled' AND s.ends_at > now())
          ORDER BY o.created_at LIMIT 1`, [ALEX])
        await ui.signInAs(ALEX)
        await ui.goto('/lessons')
        const rowButton = `[...document.querySelectorAll('main li button')].find((b) => norm(b.innerText).startsWith(${q(lesson.title)}))`
        await ui.waitFor('the lesson row', `return !!${rowButton}`)
        await ui.run(`${rowButton}.click(); return true`)
        const sheet = await ui.waitFor<string>('the price sheet', `const d = document.querySelector('[role=dialog]'); return d && d.querySelector('form') ? norm(d.innerText) : null`)
        const shownId = await ui.run<string>(`const a = [...document.querySelectorAll('[role=dialog] a')].find((x) => norm(x.innerText) === ${q(PRICE_SHEET_COPY.allDetails)}); return new URL(a.href).pathname.split('/').pop()`)
        const shownOffer = await one<{ price: number; minutes: number }>(db, `SELECT price_cents AS price, duration_minutes AS minutes FROM offerings WHERE id = $1`, [shownId])
        for (const want of [PRICE_SHEET_COPY.price, PRICE_SHEET_COPY.length, PRICE_SHEET_COPY.minutes.replace('{n}', String(shownOffer.minutes)), PRICE_SHEET_COPY.freeCancel, PRICE_SHEET_COPY.allDetails]) check(sheet.includes(want), `The sheet lacks "${want}": ${sheet}`)
        const next = (shownOffer.price + 500) / 100
        await fill(ui, PRICE_SHEET_COPY.price, String(next), '[role=dialog]')
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(PRICE_SHEET_COPY.save)}).click(); return true`)
        await ui.waitFor('the saved toast', `return toasts().includes(${q(PRICE_SHEET_COPY.saved)})`)
        const after = await one<{ price: number }>(db, `SELECT price_cents AS price FROM offerings WHERE id = $1`, [shownId])
        check(after.price === shownOffer.price + 500, `price is ${after.price}, wanted ${shownOffer.price + 500}`)
        await db.query(`UPDATE offerings SET price_cents = $2 WHERE id = $1`, [shownId, shownOffer.price])
        const seen: string[] = []
        for (const [label, path, title] of [[ME_COPY.prices, '/me/prices', ME_COPY.prices], [ME_COPY.cancelRules, '/me/cancel-rules', ME_COPY.cancelRules]] as const) {
          await ui.waitFor('the sheet to close', `return !document.querySelector('[role=dialog]')`)
          const link = `[...document.querySelectorAll('main a')].find((a) => norm(a.innerText) === ${q(label)})`
          for (let tries = 0; tries < 3; tries++) {
            await ui.goto('/me')
            const there = await ui.waitFor(`the ${label} row`, `return location.pathname === '/me' && !!${link} ? true : null`, { timeoutMs: 20_000 }).catch(() => false)
            if (there) break
          }
          await ui.waitFor(`the ${label} row`, `return location.pathname === '/me' && !!${link} ? true : null`)
          const href = await ui.run<string>(`return new URL(${link}.href).pathname`)
          check(href === path, `${label} opens ${href}`)
          await ui.goto(path)
          const page = await ui.waitFor<{ title: string; saveBottom: number; vh: number }>(`${label} page`, `const h = document.querySelector('main h1'); const s = [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(PRICE_SHEET_COPY.save)}); return h && s ? { title: norm(h.innerText), saveBottom: s.getBoundingClientRect().bottom, vh: document.querySelector('nav.fixed').getBoundingClientRect().top } : null`)
          check(page.title === title && page.saveBottom <= page.vh, `${label}: title "${page.title}", Save ends at ${Math.round(page.saveBottom)} under ${Math.round(page.vh)}`)
          await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(PRICE_SHEET_COPY.save)}).click(); return true`)
          await ui.waitFor(`${label} saved`, `return toasts().includes(${q(PRICE_SHEET_COPY.saved)})`)
          seen.push(`${label} → ${path}`)
        }
        return `${lesson.title}: sheet shows price, ${lesson.minutes} min, cancel window, All details; Save → "${PRICE_SHEET_COPY.saved}"; ${seen.join(', ')}, Save on screen`
      },
    },
    {
      name: 'The coach page fits a narrow phone and has no leave button',
      run: async () => {
        const coach = await one<{ slug: string }>(db, `SELECT pr.slug FROM providers pr JOIN users u ON u.id = pr.user_id WHERE u.email = $1`, [ALEX])
        await ui.signInAs(MAYA)
        await ui.goto(`/p/${coach.slug}`)
        const r = await ui.waitFor<{ over: string[]; leave: boolean; buttons: string[] }>('the coach page', `
          const m = document.querySelector('main h1'); if (!m) return null;
          const w = document.documentElement.clientWidth;
          const els = [...document.querySelectorAll('main section:first-of-type button, main section:first-of-type a')];
          return { over: els.filter((e) => e.getBoundingClientRect().right > w + 1).map((e) => norm(e.innerText)), leave: /Remove .* from my coaches/.test(text()), buttons: els.map((e) => norm(e.innerText)).filter(Boolean) }`)
        check(!r.over.length, `Runs off the right edge: ${r.over.join(', ')}`)
        check(!r.leave, 'The leave-coach button is still there')
        const booked = await ui.waitFor<number>('the booked badges', `const n = [...document.querySelectorAll('main a[href^="/s/"]')].filter((a) => norm(a.innerText).includes(${q(SESSION_MINE_COPY.booked)})).length; return n || null`)
        const fullOnMine = await ui.run<number>(`return [...document.querySelectorAll('main a[href^="/s/"]')].filter((a) => norm(a.innerText).includes(${q(SESSION_MINE_COPY.booked)}) && /waitlist/i.test(norm(a.innerText))).length`)
        check(fullOnMine === 0, `${fullOnMine} of Maya's own sessions still say waitlist`)
        const signedUp = await ui.run<string[]>(`return [...document.querySelectorAll('main a[href^="/e/"]')].filter((a) => norm(a.innerText).includes(${q(EVENT_MINE_COPY.signedUp)})).map((a) => norm(a.innerText).split(' · ')[0])`)
        check(signedUp.length > 0, 'No event card says You’re signed up')
        return `buttons ${r.buttons.join(', ')} fit; no leave button; ${booked} session(s) say "${SESSION_MINE_COPY.booked}"; "${EVENT_MINE_COPY.signedUp}" on ${signedUp.join(', ')}`
      },
    },
    {
      name: 'Pushed pages open at the top, email invites get Resend, bill page targets are 44pt',
      run: async () => {
        await ui.signInAs(ALEX)
        const opened: string[] = []
        for (const [from, label, path] of [['/me', ME_COPY.prices, '/me/prices'], ['/calendar', ME_TABS_COPY.me, '/me']] as const) {
          await ui.goto(from)
          await ui.waitFor(`${from} to load`, `return document.querySelector('main') && document.documentElement.scrollHeight > 0 ? true : null`)
          await ui.run(`window.scrollTo(0, 400); return true`)
          await ui.run(`window.__e2eLeaving = location.href; [...document.querySelectorAll('a')].find((a) => norm(a.innerText) === ${q(label)} && new URL(a.href).pathname === ${q(path)}).click(); return true`)
          const first = await ui.waitFor<{ y: number }>(`${path} after the tap`, `return location.pathname === ${q(path)} && document.querySelector('main h1') ? { y: window.scrollY } : null`)
          await new Promise((r) => setTimeout(r, 800))
          const settled = await ui.run<number>(`return window.scrollY`)
          check(settled === 0, `${path} opened at ${settled}pt (first ${first.y}pt), not the top`)
          opened.push(`${path} at 0`)
        }
        await ui.goto('/me')
        await ui.waitFor('Me to load', `return document.querySelector('main h1') ? true : null`)
        const before = await ui.run<number>(`window.scrollTo(0, document.documentElement.scrollHeight); return window.scrollY`)
        check(before > 100, `Me only scrolls to ${before}pt`)
        await ui.run(`[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname === '/me/prices').click(); return true`)
        await ui.waitFor('Prices', `return location.pathname === '/me/prices' && document.querySelector('main h1') ? true : null`)
        await ui.run(`history.back(); return true`)
        await ui.waitFor('Me again', `return location.pathname === '/me' && document.querySelector('main h1') ? true : null`)
        await new Promise((r) => setTimeout(r, 1200))
        const after = await ui.run<number>(`return window.scrollY`)
        check(after > 100, `Back to Me landed at ${after}pt, not where it was (${before}pt)`)
        opened.push(`Back to Me at ${Math.round(after)}pt (was ${Math.round(before)}pt)`)
        await ui.goto('/invite')
        const email = await ui.waitFor<{ tag: string; size: number }>('an email invite row', `const li = [...document.querySelectorAll('main section li')].find((x) => /@/.test(norm(x.innerText))); if (!li) return null; const b = [...li.querySelectorAll('button, a')].find((x) => norm(x.innerText) === ${q(INVITE_PAGE_COPY.resend)}); if (!b) return { tag: '', size: 0 }; const r = b.getBoundingClientRect(); return { tag: b.tagName, size: Math.min(r.height, r.width) }`)
        check(email.tag === 'BUTTON' && email.size >= 44, `email Resend ${JSON.stringify(email)}`)
        const bill = await one<{ id: string }>(db, `
          SELECT b.id FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND b.payment_status IN ('due','unpaid','pending') AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [MAYA])
        await ui.signInAs(MAYA)
        await ui.goto(`/b/${bill.id}`)
        const sizes = await ui.waitFor<{ coach: number; other: number | null }>('the bill page', `const c = [...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname.startsWith('/p/')); if (!c) return null; const o = [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(INVITE_COPY.payAnotherWay)}); return { coach: c.getBoundingClientRect().height, other: o ? o.getBoundingClientRect().height : null }`)
        check(sizes.coach >= 44 && (sizes.other === null || sizes.other >= 44), `bill page targets ${JSON.stringify(sizes)}`)
        return `${opened.join(', ')}; email Resend button (${Math.round(email.size)}pt); bill page coach link ${Math.round(sizes.coach)}pt${sizes.other === null ? '' : `, Pay another way ${Math.round(sizes.other)}pt`}`
      },
    },
    {
      name: 'Sign in stays above the keyboard',
      run: async () => {
        await ui.signOut()
        await ui.goto('/login')
        await ui.waitFor('the sign-in page', `return [...document.querySelectorAll('label')].some((l) => norm(l.innerText).startsWith(${q(AUTH_COPY.phoneLabel)}))`)
        await fill(ui, AUTH_COPY.phoneLabel, '(415) 555-0103')
        await ui.run(`[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(AUTH_COPY.continue)}).click(); return true`)
        await ui.waitFor('the password step', `return [...document.querySelectorAll('label')].some((l) => norm(l.innerText).startsWith(${q(AUTH_COPY.passwordLabel)}))`)
        await ui.run(js(`field(${q(AUTH_COPY.passwordLabel)}).focus(); return true`))
        const r = await ui.waitFor<{ bottom: number; visible: number; keyboard: boolean }>('Sign in above the keyboard', `
          const vv = window.visualViewport; const keyboard = vv.height < window.innerHeight - 100;
          const b = [...document.querySelectorAll('main button')].find((x) => norm(x.innerText) === ${q(AUTH_COPY.signIn)});
          if (!b) return null; const bottom = b.getBoundingClientRect().bottom, visible = vv.offsetTop + vv.height;
          return !keyboard || bottom <= visible ? { bottom, visible, keyboard } : null`, { timeoutMs: 15_000 })
        return r.keyboard ? `keyboard up: Sign in ends at ${Math.round(r.bottom)}, visible to ${Math.round(r.visible)}` : 'no software keyboard on this run; Sign in on screen'
      },
    },
    {
      name: 'Back links and small actions are 44pt tappable elements',
      run: async () => {
        type Hit = { h: number; w: number; d: string; misses: string[] }
        const measure = (finder: string) => `const el = (${finder}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const d = getComputedStyle(el).display;
          const pts = [['top-left', r.left + 4, r.top + 4], ['bottom-right', r.right - 4, r.bottom - 4], ['top-middle', r.left + r.width / 2, r.top + 4], ['bottom-left', r.left + 4, r.bottom - 4]];
          const misses = pts.filter(([, x, y]) => { const h = document.elementFromPoint(x, y); return !(h === el || el.contains(h)) }).map(([n, x, y]) => n + '→' + (document.elementFromPoint(x, y)?.tagName || 'none'));
          return { h: Math.round(r.height), w: Math.round(r.width), d, misses }`
        const ok = (m: Hit) => m.h >= 44 && m.w >= 44 && m.misses.length === 0
        const seen: string[] = []
        const checkOn = async (what: string, finder: string) => {
          const m = await ui.waitFor<Hit>(what, measure(finder))
          check(ok(m), `${what}: ${m.w}×${m.h} (${m.d}), corner taps missing: ${m.misses.join(', ') || 'none'}`)
          seen.push(`${what} ${m.w}×${m.h}`)
        }
        const back = (label: string, href: string) => `[...document.querySelectorAll('main a')].find((a) => norm(a.innerText) === ${q(label)} && new URL(a.href).pathname === ${q(href)})`
        const session = await one<{ id: string; offeringId: string }>(db, `SELECT s.id, s.offering_id AS "offeringId" FROM sessions s JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id WHERE u.email = $1 AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [ALEX])
        const event = await one<{ id: string }>(db, `SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id AND h.status = 'accepted' JOIN users u ON u.id = h.user_id WHERE u.email = $1 LIMIT 1`, [ALEX])
        await ui.signInAs(ALEX)
        for (const [path, label, href] of [
          ['/lessons', ME_TABS_COPY.me, '/me'], ['/students', ME_TABS_COPY.me, '/me'], ['/me/prices', ME_TABS_COPY.me, '/me'], ['/money', ME_TABS_COPY.me, '/me'],
          ['/me/public', ME_TABS_COPY.me, '/me'], ['/settings/account', ME_TABS_COPY.me, '/me'], ['/invite', ME_TABS_COPY.chat, '/messages'],
          [`/sessions/${session.id}`, ME_TABS_COPY.calendar, '/calendar'], [`/offerings/${session.offeringId}`, ME_COPY.lessons, '/lessons'], [`/events/${event.id}`, ME_COPY.lessons, '/lessons'],
        ] as const) {
          await ui.goto(path)
          await checkOn(`${path} ‹ ${label}`, back(label, href))
        }
        await ui.goto('/invite')
        await checkOn('Invite Share', `[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(INVITE_PAGE_COPY.share)})`)
        await checkOn('Invite Copy link', `[...document.querySelectorAll('main button')].find((b) => /^Copy/.test(norm(b.innerText)))`)
        const student = await one<{ playerId: string }>(db, `SELECT c.player_id AS "playerId" FROM clients c JOIN providers pr ON pr.id = c.provider_id JOIN users u ON u.id = pr.user_id JOIN players p ON p.id = c.player_id JOIN users m ON m.id = p.user_id WHERE u.email = $1 AND m.email = $2`, [ALEX, MAYA])
        await ui.goto(`/crew/${student.playerId}`)
        await checkOn('student page ‹ Students', back(ME_LISTS_COPY.students, '/students'))
        await ui.goto('/messages')
        await checkOn('Chat Invite', `[...document.querySelectorAll('main a')].find((a) => norm(a.innerText) === ${q(INVITE_PAGE_COPY.title)})`)
        await checkOn('the bell', `document.querySelector('header a[href="/notifications"]')`)
        for (const t of [ME_TABS_COPY.calendar, ME_TABS_COPY.chat, ME_TABS_COPY.find, ME_TABS_COPY.me]) {
          await checkOn(`tab ${t}`, `[...document.querySelectorAll('nav.fixed a')].find((a) => norm(a.innerText).startsWith(${q(t)}))`)
        }
        await ui.goto('/me')
        await ui.waitFor('the name button', `return !![...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === ${q(ME_EDIT_COPY.editLabel)})`)
        await ui.run(`[...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === ${q(ME_EDIT_COPY.editLabel)}).click(); return true`)
        await checkOn('name sheet Close', `[...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(ME_EDIT_COPY.close)})`)
        const bill = await one<{ id: string }>(db, `
          SELECT b.id FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND b.payment_status IN ('due','unpaid','pending') AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [MAYA])
        await ui.signInAs(MAYA)
        await ui.goto(`/b/${bill.id}`)
        await checkOn('bill ‹ Money', back(ME_COPY.money, '/money'))
        await checkOn('bill coach link', `[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname.startsWith('/p/'))`)
        const smallButton = `[...document.querySelectorAll('main button')].find((b) => b.className.includes('rounded-lg') && b.getClientRects().length)`
        if (await ui.run<boolean>(`return !!(${smallButton})`)) await checkOn('a small button on the bill page', smallButton)
        const lesson = await one<{ id: string }>(db, `SELECT s.id FROM sessions s JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id JOIN offerings o ON o.id = s.offering_id WHERE u.email = $1 AND s.status = 'scheduled' AND s.starts_at > now() AND o.visibility = 'public' ORDER BY s.starts_at LIMIT 1`, [ALEX])
        await ui.goto(`/s/${lesson.id}`)
        await checkOn('lesson page back to the coach', `[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname.startsWith('/p/'))`)
        await ui.goto('/settings/family')
        const familyTitle = await ui.run<string>(`return norm(document.querySelector('main h1')?.innerText || '')`)
        check(familyTitle === '' || familyTitle === ME_COPY.family, `family page title "${familyTitle}"`)
        await ui.signOut()
        await ui.goto('/login')
        await ui.waitFor('the sign-in page', `return [...document.querySelectorAll('label')].some((l) => norm(l.innerText).startsWith(${q(AUTH_COPY.phoneLabel)}))`)
        await fill(ui, AUTH_COPY.phoneLabel, '(415) 555-0103')
        await ui.run(`[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(AUTH_COPY.continue)}).click(); return true`)
        for (const label of [AUTH_COPY.changeNumber, AUTH_COPY.textCode, AUTH_COPY.forgot]) {
          await checkOn(`sign-in ${label}`, `[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(label)})`)
        }
        return seen.join('; ')
      },
    },
    {
      name: 'Photos: your own on Me and a kid’s on Family, set and removed',
      run: async () => {
        const pickFile = (button: string) => `
          const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.fillStyle = '#1e78c8'; g.fillRect(0, 0, 64, 64);
          return new Promise((done) => c.toBlob((blob) => {
            const input = [...document.querySelectorAll('[role=dialog] label')].find((l) => norm(l.innerText) === ${q(PHOTO_SHEET_COPY.choose)}).querySelector('input');
            const dt = new DataTransfer(); dt.items.add(new File([blob], 'me.png', { type: 'image/png' })); input.files = dt.files;
            e2e.calls.length = 0; input.dispatchEvent(new Event('change', { bubbles: true })); done(${q(button)});
          }, 'image/png'))`
        const openSheet = async (label: string) => {
          await ui.waitFor(`the ${label} button`, `return !![...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === ${q(label)})`)
          await ui.run(`[...document.querySelectorAll('main button')].find((b) => b.getAttribute('aria-label') === ${q(label)}).click(); return true`)
          await ui.waitFor('the photo sheet', `return !!document.querySelector('[role=dialog]')`)
        }
        const removeFromSheet = async (label: string, confirm: string) => {
          await openSheet(label)
          await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(PHOTO_SHEET_COPY.remove)}).click(); return true`)
          await ui.waitFor('the remove confirm', `return [...document.querySelectorAll('[role=dialog]')].some((d) => norm(d.innerText).includes(${q(confirm)}))`)
          await ui.run(`[...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(PHOTO_SHEET_COPY.remove)} && b.closest('[role=dialog]').innerText.includes(${q(confirm)})).click(); return true`)
          const gone = await waitCall(ui, 'photos.remove')
          check(gone.status === 200, `photos.remove answered ${gone.status}`)
        }
        const img = (label: string) => `const b = [...document.querySelectorAll('main button')].find((x) => x.getAttribute('aria-label') === ${q(label)}); return b && b.querySelector('img') ? b.querySelector('img').getAttribute('src') : null`
        await ui.signInAs(MAYA)
        await ui.goto('/me')
        await openSheet(PHOTO_SHEET_COPY.mine)
        await ui.run(pickFile('mine'))
        const mine = await waitCall(ui, 'photos.set')
        check(mine.status === 200, `photos.set answered ${mine.status} ${mine.body}`)
        const src = await ui.waitFor<string>('the photo on Me', img(PHOTO_SHEET_COPY.mine))
        check(src.startsWith('/api/photos/'), `Me shows ${src}`)
        await removeFromSheet(PHOTO_SHEET_COPY.mine, PHOTO_SHEET_COPY.removeMine)
        await ui.waitFor('initials again', `const b = [...document.querySelectorAll('main button')].find((x) => x.getAttribute('aria-label') === ${q(PHOTO_SHEET_COPY.mine)}); return b && !b.querySelector('img') ? true : null`)
        const kid = await one<{ id: string; name: string }>(db, `SELECT p.id, p.display_name AS name FROM players p JOIN users u ON u.id = p.guardian_user_id WHERE u.email = $1 AND p.removed_at IS NULL ORDER BY p.display_name LIMIT 1`, [DAVE])
        const first = kid.name.split(' ')[0]
        const kidLabel = PHOTO_SHEET_COPY.kid.replace('{name}', first)
        await ui.signInAs(DAVE)
        await ui.goto('/settings/family')
        await openSheet(kidLabel)
        const seenBy = await ui.run<string>(`return norm(document.querySelector('[role=dialog]').innerText)`)
        check(seenBy.includes(PHOTO_SHEET_COPY.kidSeenBy.replace('{name}', first)), `the kid sheet reads "${seenBy}"`)
        await ui.run(pickFile('kid'))
        const set = await waitCall(ui, 'photos.set')
        check(set.status === 200, `photos.set for ${first} answered ${set.status} ${set.body}`)
        await ui.waitFor(`${first}'s photo`, img(kidLabel))
        await ui.goto('/me')
        await ui.waitFor(`${first}'s photo on Me`, `const a = [...document.querySelectorAll('main a')].find((x) => norm(x.innerText).includes(${q(kid.name)})); return a && a.querySelector('img') ? true : null`)
        await ui.goto('/settings/family')
        await removeFromSheet(kidLabel, PHOTO_SHEET_COPY.removeKid.replace('{name}', first))
        return `Maya: photo set (${src.split('/').pop()}) and removed; ${first}: photo set, shown on Family and Me, removed`
      },
    },
    {
      name: 'Chat list: filters, search across people, and Unread from the row action',
      run: async () => {
        await ui.signInAs(ALEX)
        await ui.goto('/messages')
        const rows = `[...document.querySelectorAll('main a[href^="/messages/cnv_"]')]`
        await ui.waitFor('chat rows', `return ${rows}.length > 0 ? true : null`)
        const all = await ui.run<number>(`return ${rows}.length`)
        await ui.run(`[...document.querySelectorAll('main [role=tab]')].find((b) => norm(b.innerText) === ${q(CHAT_LIST_COPY.groups)}).click(); return true`)
        const groups = await ui.waitFor<number>('the Groups filter', `const t = [...document.querySelectorAll('main [role=tab]')].find((b) => norm(b.innerText) === ${q(CHAT_LIST_COPY.groups)}); return t.getAttribute('aria-selected') === 'true' ? ${rows}.length + 1 : null`)
        check(groups - 1 < all && groups - 1 > 0, `Groups shows ${groups - 1} of ${all}`)
        const noDirect = await ui.run<boolean>(`return !${rows}.some((a) => norm(a.innerText).includes('Maya Chen'))`)
        check(noDirect, 'Groups still lists the 1:1 with Maya')
        await ui.run(`[...document.querySelectorAll('main [role=tab]')].find((b) => norm(b.innerText) === ${q(CHAT_LIST_COPY.all)}).click(); return true`)
        const mayaRow = `${rows}.find((a) => norm(a.innerText).includes('Maya Chen'))`
        await ui.waitFor('Maya’s chat', `return ${mayaRow} ? true : null`)
        await ui.run(`e2e.calls.length = 0; [...${mayaRow}.closest('li').querySelectorAll('button')].find((b) => norm(b.innerText) === ${q(CHAT_LABELS.unread)}).click(); return true`)
        const unread = await waitCall(ui, 'messages.markUnread')
        check(unread.status === 200, `messages.markUnread answered ${unread.status}`)
        await ui.waitFor('the unread badge', `const a = ${mayaRow}; return a && a.querySelector('.bg-red-600') ? true : null`)
        await ui.run(js(`setv(document.getElementById('chat-search'), 'Ken'); return true`))
        const found = await ui.waitFor<string>('search results', `const s = [...document.querySelectorAll('main section')].find((x) => x.getAttribute('aria-label') === ${q(CHAT_LIST_COPY.people)}); const t = norm(document.querySelector('main').innerText); return t.includes('Ken Ito') ? t.slice(0, 120) : null`)
        return `All ${all}, Groups ${groups - 1} (no 1:1s); Maya marked unread; search "Ken" → ${found.includes('Ken Ito') ? 'Ken Ito' : found}`
      },
    },
    {
      name: '1:1 chat: send, Book opens the lesson form with For, Invite to sends',
      run: async () => {
        const maya = await one<{ playerId: string }>(db, `SELECT p.id AS "playerId" FROM players p JOIN users u ON u.id = p.user_id WHERE u.email = $1`, [MAYA])
        await ui.signInAs(ALEX)
        await ui.goto('/messages')
        const mayaRow = `[...document.querySelectorAll('main a[href^="/messages/cnv_"]')].find((a) => norm(a.innerText).includes('Maya Chen'))`
        await ui.waitFor('Maya’s chat', `return ${mayaRow} ? true : null`)
        await ui.run(`window.__e2eLeaving = location.href; ${mayaRow}.click(); return true`)
        await ui.waitFor('the thread', `return document.getElementById('composer') ? true : null`)
        const text = `See you Thursday ${run}`
        await ui.run(js(`setv(document.getElementById('composer'), ${q(text)}); return true`))
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(THREAD_COPY.send)}).click(); return true`)
        const sent = await waitCall(ui, 'messages.send')
        check(sent.status === 200, `messages.send answered ${sent.status}`)
        await ui.waitFor('the sent bubble', `return text().includes(${q(text)}) ? true : null`)
        const book = await ui.run<string>(`const a = [...document.querySelectorAll('main a')].find((x) => norm(x.innerText) === ${q(CHAT_LABELS.bookThemIn)}); return a ? new URL(a.href).pathname + new URL(a.href).search : ''`)
        check(book.startsWith('/offerings/new?') && book.includes(`for=${maya.playerId}`), `Book goes to ${book}`)
        await ui.run(`[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(INVITE_TO_SHEET_COPY.title)}).click(); return true`)
        const options = await ui.waitFor<string[]>('the Invite to sheet', `const d = document.querySelector('[role=dialog]'); return d ? [...d.querySelectorAll('[role=radio]')].map((b) => norm(b.innerText)) : null`)
        check(options.length > 0, 'Invite to lists nothing')
        await ui.run(`document.querySelector('[role=dialog] [role=radio]').click(); return true`)
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(INVITE_TO_SHEET_COPY.send)}).click(); return true`)
        const invited = await waitCall(ui, 'invites.send')
        check(invited.status === 200, `invites.send answered ${invited.status} ${invited.body}`)
        await ui.goto(book)
        const forName = await ui.waitFor<string>('the lesson form For', `const l = [...document.querySelectorAll('label')].find((x) => norm(x.innerText).startsWith(${q(LESSON_FOR_COPY.label.split(' (')[0])})); const s = l && (l.control || document.getElementById(l.htmlFor)); return s && s.value ? s.options[s.selectedIndex].text : null`)
        check(forName.includes('Maya'), `the form opened For ${forName}`)
        return `sent "${text}"; Book → form For ${forName}; Invite to listed ${options.length}, sent to "${options[0].slice(0, 30)}"`
      },
    },
    {
      name: 'Group info: members to a person page, Mute, Show my name and the coach’s mode',
      run: async () => {
        await ui.signInAs(MAYA)
        await ui.goto('/messages')
        await ui.waitFor('Maya’s chats', `return document.querySelector('main a[href^="/messages/cnv_"]') ? true : null`)
        const clinic = await one<{ id: string }>(db, `SELECT c.id FROM conversations c WHERE c.kind = 'offering' AND c.title ILIKE '%Doubles Clinic%' LIMIT 1`)
        await ui.goto(`/messages/${clinic.id}/info`)
        const sw = (label: string) => `[...document.querySelectorAll('main [role=switch]')].find((b) => norm(b.innerText) === ${q(label)})`
        await ui.waitFor('the switches', `return ${sw(CHAT_LABELS.showName)} ? true : null`)
        for (const label of [CHAT_LABELS.showName, CHAT_LABELS.mute]) {
          const before = await ui.run<string>(`return ${sw(label)}.getAttribute('aria-checked')`)
          await ui.run(`e2e.calls.length = 0; ${sw(label)}.click(); return true`)
          const name = label === CHAT_LABELS.mute ? 'messages.mute' : 'messages.setShowName'
          const r = await waitCall(ui, name)
          check(r.status === 200, `${name} answered ${r.status}`)
          await ui.waitFor(`${label} flipped`, `return ${sw(label)}.getAttribute('aria-checked') !== ${q(before)} ? true : null`)
          await ui.run(`e2e.calls.length = 0; ${sw(label)}.click(); return true`)
          await waitCall(ui, name)
        }
        await ui.signInAs(ALEX)
        await ui.goto(`/messages/${clinic.id}/info`)
        const mode = (m: string) => `[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(m)})`
        await ui.waitFor('the mode buttons', `return ${mode(CHAT_LABELS.announcement)} ? true : null`)
        await ui.run(`e2e.calls.length = 0; ${mode(CHAT_LABELS.announcement)}.click(); return true`)
        const set = await waitCall(ui, 'messages.setMode')
        check(set.status === 200, `messages.setMode answered ${set.status}`)
        await ui.waitFor('Announcement on', `return ${mode(CHAT_LABELS.announcement)}.getAttribute('aria-pressed') === 'true' ? true : null`)
        await ui.signInAs(MAYA)
        await ui.goto(`/messages/${clinic.id}`)
        await ui.waitFor('the announcement footer', `return text().includes(${q(MESSAGE_COPY.announcement.split('{coach}')[0])}) && !document.getElementById('composer') ? true : null`)
        await ui.signInAs(ALEX)
        await ui.goto(`/messages/${clinic.id}/info`)
        await ui.waitFor('the mode buttons', `return ${mode(CHAT_LABELS.chat)} ? true : null`)
        await ui.run(`e2e.calls.length = 0; ${mode(CHAT_LABELS.chat)}.click(); return true`)
        await waitCall(ui, 'messages.setMode')
        const person = await ui.run<string>(`const a = [...document.querySelectorAll('main a[href^="/people/"]')][0]; return a ? a.getAttribute('href') : null`)
        check(Boolean(person), 'No member links to a person page')
        await ui.goto(person!)
        const back = await ui.waitFor<string>('the person page', `const a = [...document.querySelectorAll('main a')].find((x) => new URL(x.href).pathname.endsWith('/info')); return a && document.querySelector('main h1') ? norm(a.innerText) : null`)
        check(back === ME_TABS_COPY.chat, `the person page back link says "${back}"`)
        return `Maya: Show my name and Mute flip and back; Alex: Announcement → Maya sees no composer and the reply line → back to Group chat; member → ${person!.split('?')[0]} with ‹ ${back}`
      },
    },
    {
      name: 'Person page from Students: Message, Book, Invite to, notes',
      run: async () => {
        await ui.signInAs(ALEX)
        await ui.goto('/students')
        await ui.waitFor('a student row', `return document.querySelector('main a[href^="/people/"]') ? true : null`)
        await ui.run(`window.__e2eLeaving = location.href; document.querySelector('main a[href^="/people/"]').click(); return true`)
        await ui.waitForNewPage('the person page')
        const page = await ui.waitFor<{ back: string; buttons: string[]; sections: string[] }>('the person page', `const m = document.querySelector('main'); if (!m || !m.querySelector('h1')) return null; return { back: norm([...m.querySelectorAll('a')].find((a) => new URL(a.href).pathname === '/students')?.innerText || ''), buttons: [...m.querySelectorAll('button, a')].map((b) => norm(b.innerText)).filter((t) => [${q(STUDENT_LABELS.message)}, ${q(STUDENT_LABELS.bookFor)}, ${q(STUDENT_LABELS.invite)}].includes(t)), sections: [...m.querySelectorAll('section')].map((s) => s.getAttribute('aria-label')) }`)
        check(page.back === ME_LISTS_COPY.students, `back says "${page.back}"`)
        check([STUDENT_LABELS.message, STUDENT_LABELS.bookFor, STUDENT_LABELS.invite].every((b) => page.buttons.includes(b)), `buttons ${page.buttons.join(', ')}`)
        const note = `Works on second serve ${run}`
        await fill(ui, PERSON_COPY.notes, note)
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(PERSON_COPY.save)}).click(); return true`)
        const saved = await waitCall(ui, 'clients.update')
        check(saved.status === 200, `clients.update answered ${saved.status}`)
        await ui.run(`window.__e2eLeaving = location.href; [...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(STUDENT_LABELS.message)}).click(); return true`)
        await ui.waitFor('the 1:1', `return location.pathname.startsWith('/messages/cnv_') && document.getElementById('composer') ? true : null`)
        return `‹ ${page.back}; ${page.buttons.join(', ')}; sections ${page.sections.join(', ')}; notes saved; Message opened the 1:1`
      },
    },
    {
      name: 'Requests: accept opens the 1:1, block and unblock there, report another request',
      run: async () => {
        const sam = await one<{ userId: string }>(db, `SELECT id AS "userId" FROM users WHERE email = $1`, [SAM])
        const ken = await one<{ userId: string }>(db, `SELECT id AS "userId" FROM users WHERE email = 'ken@demo.vamoverse.app'`)
        await db.query(`UPDATE users SET find_visibility = 'everyone' WHERE id = ANY($1)`, [[sam.userId, ken.userId]])
        const ask = async (email: string, userId: string, note: string) => {
          const cookie = await devCookie(baseUrl, email)
          const r = await fetch(`${baseUrl}/api/commands/connections.request`, { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: baseUrl }, body: JSON.stringify({ userId, note }) })
          check(r.ok, `connections.request from ${email} answered ${r.status} ${(await r.text()).slice(0, 200)}`)
        }
        await ask(DAVE, sam.userId, `Hi Sam, want to hit on Saturday? ${run}`)
        await ui.signInAs(SAM)
        await ui.goto('/messages')
        const reqRow = `[...document.querySelectorAll('main section')].find((s) => s.getAttribute('aria-label') === ${q(CHAT_LIST_COPY.requests)})`
        await ui.waitFor('the request', `const s = ${reqRow}; return s && norm(s.innerText).includes('Dave Kim') ? true : null`)
        const chip = await ui.run<string>(`return norm([...document.querySelectorAll('main [role=tab]')].find((b) => norm(b.innerText).startsWith(${q(CHAT_LIST_COPY.requests)}))?.innerText || '')`)
        check(chip === CHAT_LIST_COPY.requestsCount.replace('{n}', '1'), `chip says "${chip}"`)
        await ui.run(`e2e.calls.length = 0; [...${reqRow}.querySelectorAll('button')].find((b) => norm(b.innerText) === ${q(CONNECT_COPY.accept)}).click(); return true`)
        const accepted = await waitCall(ui, 'connections.accept')
        check(accepted.status === 200, `connections.accept answered ${accepted.status}`)
        const thread = await ui.waitFor<string>('the new 1:1', `return location.pathname.startsWith('/messages/cnv_') && text().includes('Dave Kim') ? location.pathname : null`)
        await ui.goto(`${thread}/info`)
        const btn = (label: string) => `[...document.querySelectorAll('main button')].find((b) => norm(b.innerText) === ${q(label)})`
        await ui.waitFor('Block', `return ${btn(CHAT_LABELS.block)} ? true : null`)
        await ui.run(`${btn(CHAT_LABELS.block)}.click(); return true`)
        await ui.waitFor('the block confirm', `return document.querySelector('[role=dialog]') ? true : null`)
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(CHAT_LABELS.block)}).click(); return true`)
        const blocked = await waitCall(ui, 'messages.block')
        check(blocked.status === 200, `messages.block answered ${blocked.status}`)
        await ui.waitFor('Unblock', `return ${btn(CHAT_LABELS.unblock)} ? true : null`)
        await ui.run(`e2e.calls.length = 0; ${btn(CHAT_LABELS.unblock)}.click(); return true`)
        const unblocked = await waitCall(ui, 'messages.unblock')
        check(unblocked.status === 200, `messages.unblock answered ${unblocked.status}`)
        await ask('ken@demo.vamoverse.app', sam.userId, `Selling rackets ${run}`)
        const req = await one<{ id: string }>(db, `SELECT id FROM connection_requests WHERE from_user_id = $1 AND to_user_id = $2 ORDER BY created_at DESC LIMIT 1`, [ken.userId, sam.userId])
        await ui.goto(`/messages/requests/${req.id}`)
        await ui.waitFor('the request page', `return text().includes(${q(REQUEST_COPY.wantsToConnect.replace('{name}', 'Ken Ito'))}) ? true : null`)
        await ui.run(`${btn(CHAT_LABELS.report)}.click(); return true`)
        await ui.waitFor('the report confirm', `return document.querySelector('[role=dialog]') ? true : null`)
        await ui.run(`e2e.calls.length = 0; [...document.querySelectorAll('[role=dialog] button')].find((b) => norm(b.innerText) === ${q(CHAT_LABELS.report)}).click(); return true`)
        const reported = await waitCall(ui, 'connections.report')
        check(reported.status === 200, `connections.report answered ${reported.status}`)
        await ui.waitFor('back on Chat', `return location.pathname === '/messages' && toasts().includes(${q(CHAT_LIST_COPY.reported)}) ? true : null`)
        return `Dave → Sam: "${chip}", Accept opened ${thread}; Block then Unblock; Ken's request reported`
      },
    },
    {
      name: 'Back links return to the page you came from; Edit the whole series is 44pt',
      run: async () => {
        const series = await one<{ id: string }>(db, `
          SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id JOIN providers pr ON pr.id = s.provider_id JOIN users u ON u.id = pr.user_id
          WHERE u.email = $1 AND o.kind = 'group' AND o.repeat_weekdays IS NOT NULL AND s.status = 'scheduled' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [ALEX])
        const backOf = `const a = document.querySelector('main a[href]'); const all = [...document.querySelectorAll('main a')].filter((x) => x.querySelector('svg.lucide-chevron-left')); const b = all[0]; return b ? { label: norm(b.innerText), href: new URL(b.href).pathname } : null`
        await ui.signInAs(ALEX)
        await ui.goto(`/s/${series.id}`)
        const manage = `[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname === ${q(`/sessions/${series.id}`)})`
        await ui.waitFor('Manage this lesson', `return ${manage} ? true : null`)
        await ui.run(`window.__e2eLeaving = location.href; ${manage}.click(); return true`)
        await ui.waitForNewPage('the manage page')
        const fromLesson = await ui.waitFor<{ label: string; href: string }>('the manage back link', `if (!location.pathname.startsWith('/sessions/')) return null; ${backOf}`)
        check(fromLesson.label === BACK_COPY.lesson && fromLesson.href === `/s/${series.id}`, `manage page back link ${JSON.stringify(fromLesson)}`)
        const edit = await ui.waitFor<{ h: number; hit: boolean; gap: number }>('Edit the whole series', `const a = [...document.querySelectorAll('main a')].find((x) => new URL(x.href).pathname.startsWith('/offerings/')); if (!a) return null; const r = a.getBoundingClientRect(); const h = document.elementFromPoint(r.left + 4, r.bottom - 4); const m = [...document.querySelectorAll('main button')].find((b) => /Message/.test(norm(b.innerText))); return { h: Math.round(r.height), hit: h === a || a.contains(h), gap: m ? Math.round(m.getBoundingClientRect().top - r.bottom) : 99 }`)
        check(edit.h >= 44 && edit.hit && edit.gap >= 8, `Edit the whole series ${JSON.stringify(edit)}`)
        await ui.goto(`/s/${series.id}`)
        const coach = `[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname.startsWith('/p/'))`
        await ui.waitFor('the coach link', `return ${coach} ? true : null`)
        await ui.run(`window.__e2eLeaving = location.href; ${coach}.click(); return true`)
        await ui.waitForNewPage('the coach page')
        const fromCoach = await ui.waitFor<{ label: string; href: string }>('the coach page back link', `if (!location.pathname.startsWith('/p/')) return null; ${backOf}`)
        check(fromCoach.label === BACK_COPY.lesson && fromCoach.href === `/s/${series.id}`, `coach page back link ${JSON.stringify(fromCoach)}`)
        const booked = await one<{ sessionId: string }>(db, `
          SELECT b.session_id AS "sessionId" FROM bookings b JOIN users u ON u.id = b.booked_by_user_id JOIN sessions s ON s.id = b.session_id
          WHERE u.email = $1 AND b.status = 'confirmed' AND s.starts_at > now() ORDER BY s.starts_at LIMIT 1`, [MAYA])
        await ui.signInAs(MAYA)
        await ui.goto(`/s/${booked.sessionId}`)
        const view = `[...document.querySelectorAll('main a')].find((a) => new URL(a.href).pathname.startsWith('/b/'))`
        await ui.waitFor('View or change it', `return ${view} ? true : null`)
        await ui.run(`window.__e2eLeaving = location.href; ${view}.click(); return true`)
        await ui.waitForNewPage('the booking page')
        const fromBooking = await ui.waitFor<{ label: string; href: string }>('the booking back link', `if (!location.pathname.startsWith('/b/')) return null; ${backOf}`)
        check(fromBooking.label === BACK_COPY.lesson && fromBooking.href === `/s/${booked.sessionId}`, `booking back link ${JSON.stringify(fromBooking)}`)
        await ui.goto(new URL(await ui.run<string>('return location.href')).pathname)
        const direct = await ui.waitFor<{ label: string; href: string }>('the booking back link opened directly', backOf)
        check(direct.label === ME_COPY.money, `opened directly, the booking says ‹ ${direct.label}`)
        return `manage ‹ ${fromLesson.label}; Edit the whole series ${edit.h}pt, ${edit.gap}pt above Message; coach page ‹ ${fromCoach.label}; booking ‹ ${fromBooking.label} (‹ ${direct.label} when opened directly)`
      },
    },
  ]
}
