import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [full] : []
  })
}

const SCOPED = [
  'src/server/modules/bookings', 'src/server/modules/schedule', 'src/server/modules/events',
  'src/server/modules/payments', 'src/server/modules/clients', 'src/server/modules/messaging',
  'src/server/modules/calendar', 'src/server/modules/providers', 'src/server/modules/discovery',
  'src/server/modules/notifications',
]

// Lines matching a SKIP rule are audit/event-record stamps, short-fuse
// security or processing windows, delivery scheduling, or the established
// COALESCE($n, now()) replace-pattern fallback — never business decisions.
// Business time comes from businessNow() (or a $n::timestamptz bind of it, or
// fixtureBusinessNow()). A new bare Date.now(), bare new Date(), or SQL now()
// on any other line fails until it is classified here or routed through the
// business clock.
const SKIP_RES = [
  /COALESCE\(.*::timestamptz, now\(\)\)/,
  /COALESCE\(setup_dismissed_at, now/,
  /updated_at = now/,
  /created_at = now/,
  /responded_at = now/,
  /sent_at = now/,
  /paid_at = .*now\(\)/,
  /left_at = .*now\(\)/,
  /joined_at = now/,
  /archived_at = now/,
  /delivered_at = now/,
  /published_at = now/,
  /rotated_at = now/,
  /disputed_at = .*now\(\)/,
  /generated_at = now/,
  /marked_at = now/,
  /completed_at = now\(\)/,
  /cancelled_at = now/,
  /answered_at = now/,
  /resolved_at = now/,
  /read_at = now/,
  /last_fetched_at = now/,
  /next_attempt_at = now/,
  /added_at = now/,
  /charge_failed_at = now/,
  /moved_at = now/,
  /move_answered_at = now/,
  /move_reminded_at = now/,
  /paid_external_at = .*now\(\)/,
  /muted_at = CASE/,
  /muted_at = now/,
  /ELSE now\(\) END/,
  /mute_until = now/,
  /last_read_at = now/,
  /last_message_at = now/,
  /texted_at = now/,
  /window_start = CASE/,
  /safety_reviewed_at = now/,
  /pay_setup_at = now/,
  /VALUES\s*\([^;]*\bnow\(\)/,
  /SELECT \$1, u\.id.*now\(\) FROM users/,
  /createdAt: new Date\(\)/,
  /DTSTAMP/,
]

const ALLOW: Record<string, { patterns: string[]; total: number; why: string }> = {
  'src/server/modules/bookings/book-time.ts': {
    patterns: ['now = new Date'],
    total: 1,
    why: 'bookTime default; the only production caller passes businessNow().',
  },
  'src/server/modules/bookings/orders.ts': {
    patterns: ['\\?\\? new Date', 'MAX_CHECKOUT_MS'],
    total: 4,
    why: 'checkout expiry fallback + payment-processing windows (wall time).',
  },
  'src/server/modules/payments/to-pay.ts': {
    patterns: ['b\\.hold_expires_at > now'],
    total: 1,
    why: 'bookings held-and-unexpired read (wall-created holds); REG held read is business-bound ($2).',
  },
  'src/server/modules/bookings/sweep.ts': {
    patterns: ['hold_expires_at < now'],
    total: 1,
    why: 'bookings hold-expiry probe (wall-created holds); REG probe is business-bound ($1).',
  },
  'src/server/modules/bookings/engine.ts': {
    patterns: ['now = Date\\.now', 'HOLD_MS', 'ends_at < now', 'starts_at > now', 'hold_expires_at < now', 'offer_expires_at < now'],
    total: 9,
    why: '30-min hold / 12-h offer window defaults (wall-created, wall-read action windows) + the wall-based completion sweep + series-accept candidate selection (fake-timer-pinned by pass-two) + bookings hold/offer expiry sweep (wall-created, wall-read pair).',
  },
  'src/server/modules/bookings/commands.ts': {
    patterns: ['undoUntil.*Date\\.now'],
    total: 1,
    why: 'mark-paid undo window (10-min action expiry).',
  },
  'src/server/modules/bookings/checkout.ts': {
    patterns: ['\\?\\? new Date', 'MAX_CHECKOUT_MS', 'chargeOn', 'repeatRows', 'isDueNow'],
    total: 7,
    why: 'checkout/charge scheduling: payment-processing windows run on wall time.',
  },
  'src/server/modules/bookings/owed.ts': {
    patterns: ['END < now', 'PAY_OPEN_SQL', 'starts_at > now', 'now = new Date', 'now = Date\\.now'],
    total: 8,
    why: 'shared owed fragments (bound via the COALESCE replace at use sites) + 24-h reminder-throttle helpers + wall-default operational gates (remindNow pay window, reminder sweep).',
  },
  'src/server/modules/schedule/phone-invites.ts': {
    patterns: ['TEXT_COOLDOWN', 'dedupeKey.*Date\\.now'],
    total: 2,
    why: 'SMS throttle + dedupe key.',
  },
  'src/server/modules/schedule/offerings.ts': {
    patterns: ['now = new Date', 'movedMine\\[0\\] \\?\\? new Date'],
    total: 3,
    why: 'series-start picker defaults + move-copy display fallback.',
  },
  'src/server/modules/schedule/sessions.ts': {
    patterns: ['starts_at <= now\\(\\) AS started'],
    total: 1,
    why: 'SELECT-level started flag (display only); every decision point compares startsAt directly against the business clock.',
  },
  'src/server/modules/events/checkout.ts': {
    patterns: ['\\?\\? new Date', 'MAX_CHECKOUT_MS'],
    total: 7,
    why: 'checkout windows: payment-processing on wall time.',
  },
  'src/server/modules/events/views.ts': {
    patterns: ['now = new Date'],
    total: 1,
    why: 'early-bird display price keeps the real clock (find-fixture-clock pins find.events to wall; charge path matches).',
  },
  'src/server/modules/events/commands.ts': {
    patterns: ['UNDO'],
    total: 1,
    why: 'mark-paid undo window (10-min action expiry).',
  },
  'src/server/modules/events/sent.ts': {
    patterns: ['\\?\\? new Date'],
    total: 1,
    why: 'display fallback when an event has no span.',
  },
  'src/server/modules/events/signups.ts': {
    patterns: ['MANUAL_GAP_MS'],
    total: 3,
    why: '24-h manual-reminder throttle (rate-limit class).',
  },
  'src/server/modules/events/registrations.ts': {
    patterns: ['waitlist \\? new Date', 'waiver \\? new Date', 'INVITE_REMIND_GAP_MS'],
    total: 3,
    why: 'creation stamps; hold/offer windows are business-created AND business-read (bound binds); invite-reminder 24-h throttle (wall rate limit).',
  },
  'src/server/modules/payments/ledger.ts': {
    patterns: ['Date\\.now'],
    total: 1,
    why: 'money-report month window defaults to the wall month (reporting; fixture money tests pin it).',
  },
  'src/server/modules/payments/message-ref.ts': {
    patterns: ['now = Date\\.now'],
    total: 2,
    why: 'message-ref token issue/check windows.',
  },
  'src/server/modules/payments/order-commands.ts': {
    patterns: ['dedupeKey'],
    total: 1,
    why: 'payment-received notice dedupe (delivery infra).',
  },
  'src/server/modules/payments/order-reminder.ts': {
    patterns: ['MANUAL_GAP_MS'],
    total: 1,
    why: '24-h manual-reminder throttle.',
  },
  'src/server/modules/payments/receipts.ts': {
    patterns: ['UNDO_MINUTES'],
    total: 1,
    why: 'receipt undo window (10-min action expiry).',
  },
  'src/server/modules/payments/simulator.ts': {
    patterns: ['Date\\.now'],
    total: 1,
    why: 'Stripe test simulator clock.',
  },
  'src/server/modules/payments/order-status.ts': {
    patterns: ['MANUAL_GAP_MS', 'b\\.hold_expires_at > now'],
    total: 3,
    why: '24-h manual-reminder throttle + bookings held-and-unexpired reads (wall-created holds); REG hold reads are business-bound ($4).',
  },
  'src/server/modules/payments/account.ts': {
    patterns: ['const to = new Date', 'created_at > now'],
    total: 2,
    why: 'money-summary trailing window anchor + pending-payment recency (reporting/processing).',
  },
  'src/server/modules/payments/holds.ts': {
    patterns: ['Date\\.now'],
    total: 2,
    why: 'hold-notice now defaults (wall for bookings; events callers pass business time explicitly).',
  },
  'src/server/modules/payments/settlement.ts': {
    patterns: ['date_trunc', 'created_at < now'],
    total: 2,
    why: 'settlement shard jitter ordering + pending-payment recency window (processing infra).',
  },
  'src/server/modules/clients/clients.ts': {
    patterns: ['starts_at < now', 'paidAt.*now\\(\\) - interval'],
    total: 2,
    why: 'paid-history listing (reporting windows).',
  },
  'src/server/modules/messaging/messages.ts': {
    patterns: ['now: string = .now..', 'email_status|created_at > now', 'ends_at < now'],
    total: 5,
    why: 'PAST/qualifying fragment now-literal params (bound at use sites) + notification email-dedupe window + per-date archive sweep (wall-clock housekeeping 24h after the session ends). Build 80 Delete-for-me dropped the hidden-visibility now param: hidden never consults the past/active clock.',
  },
  'src/server/modules/messaging/notify-tier.ts': {
    patterns: ['mute_until > now'],
    total: 3,
    why: 'mute delivery suppression reads (real delivery time).',
  },
  'src/server/modules/messaging/adult-group.ts': {
    patterns: ['window_start <= now'],
    total: 1,
    why: 'hourly rate-limit window (the companion stamp writes are skipped as audit).',
  },
  'src/server/modules/messaging/adult-group-lifecycle.ts': {
    patterns: ['now\\(\\) \\+', 'deadline - now'],
    total: 2,
    why: 'JS compute-budget timeout, not a business decision.',
  },
  'src/server/modules/calendar/coach.ts': {
    patterns: ['fixtureTime\\?\\.getTime|fixtureTime \\?\\? new Date'],
    total: 2,
    why: 'already fixture-aware branches.',
  },
  'src/server/modules/calendar/feed.ts': {
    patterns: ['BETWEEN now', 'updated_at > now', 'new Date\\(\\)'],
    total: 10,
    why: 'device feed sync windows/retention + feed stamps (delivery infra).',
  },
  'src/server/modules/calendar/list.ts': {
    patterns: ['formatToParts\\(ne'],
    total: 1,
    why: 'timezone-name formatting needs a Date instance; the value is irrelevant.',
  },
  'src/server/modules/calendar/todo-completion.ts': {
    patterns: ['\\?\\? new Date'],
    total: 1,
    why: 'display fallback timestamp.',
  },
  'src/server/modules/calendar/todo-thread.ts': {
    patterns: ['const now = new Date', 'completed_at > now'],
    total: 2,
    why: 'display fallback + recently-completed recency window (real actions).',
  },
  'src/server/modules/calendar/todo-list.ts': {
    patterns: ['sent_at > now', 's\\.ends_at < now\\(\\) AND'],
    total: 3,
    why: 'manual-reminder 1-day throttle + the wall branch of the established at-or-wall endedWhere (callers pass at for business reads).',
  },
  'src/server/modules/providers/certifications.ts': {
    patterns: ['expires_on|new Date'],
    total: 4,
    why: 'credential expiry is a real-calendar date + form-year validation.',
  },
  'src/server/modules/providers/commands.ts': {
    patterns: ['const now = new Date'],
    total: 1,
    why: 'settings-screen availability-picker defaults (creation defaults).',
  },
  'src/server/modules/providers/setup.ts': {
    patterns: ['now = .now'],
    total: 1,
    why: 'already fixture-aware FIND_PROVIDER_SQL param.',
  },
  'src/server/modules/discovery/discovery.ts': {
    patterns: ['s\\.starts_at > now'],
    total: 2,
    why: 'OPEN_SESSION wall branch of the fixture ternary (callers bind business time when set).',
  },
  'src/server/modules/discovery/find.ts': {
    patterns: ['\\? `s\\.starts_at > now'],
    total: 3,
    why: 'wall branches of the fixture ternaries (callers bind business time when set).',
  },
  'src/server/modules/notifications/apns.ts': {
    patterns: ['now = Date\\.now'],
    total: 1,
    why: 'APNs provider-token window.',
  },
  'src/server/modules/notifications/dispatcher.ts': {
    patterns: ['next_attempt_at <= now', 'THEN now', 'const now = new Date'],
    total: 4,
    why: 'push-delivery scheduling (delivery infra).',
  },
  'src/server/modules/notifications/phone-change-notices.ts': {
    patterns: ['next_attempt_at', 'expires_at < now', 'created_at < now'],
    total: 3,
    why: 'OTP delivery scheduling + token cleanup.',
  },
}

const HIT = /(Date\.now\(\)|new Date\(\)|(?<![A-Za-z0-9_.])now\(\))/g

describe('no new bare wall-clock reads in business-logic modules', () => {
  it('every Date.now(), bare new Date(), and SQL now() is skipped as a stamp or classified in ALLOW', () => {
    const files = SCOPED.flatMap(walk)
    const unlisted: string[] = []
    const counts: Record<string, number> = {}
    for (const file of files) {
      const rel = path.relative('', file).replace(/\\/g, '/')
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((text, i) => {
        HIT.lastIndex = 0
        if (!HIT.test(text)) return
        if (SKIP_RES.some((re) => re.test(text))) return
        counts[rel] = (counts[rel] ?? 0) + [...text.matchAll(new RegExp(HIT.source, 'g'))].length
        const entry = ALLOW[rel]
        const ok = entry?.patterns.some((p) => new RegExp(p).test(text))
        if (!ok) unlisted.push(`${rel}:${i + 1}: ${text.trim().slice(0, 140)}`)
      })
    }
    expect(unlisted).toEqual([])
    for (const [file, entry] of Object.entries(ALLOW)) {
      expect(counts[file] ?? 0, file).toBe(entry.total)
    }
  })

  it('hold/offer windows anchored to business creation are read on the business clock', () => {
    const src = (rel: string) => readFileSync(rel, 'utf8')
    const reg = src('src/server/modules/events/registrations.ts')
    expect(reg).toContain('new Date(businessNow().getTime() + HOLD_MS)')
    expect(reg).toContain('businessNow().getTime() + OFFER_MS')
    expect(reg).toContain('hold_expires_at < $1::timestamptz')
    expect(reg).toContain('hold_expires_at < $2::timestamptz')
    const dayCancel = src('src/server/modules/schedule/day-cancel.ts')
    expect(dayCancel).toContain('r.hold_expires_at < $4::timestamptz')
    const todo = src('src/server/modules/calendar/todo-list.ts')
    expect(todo).toContain('s.starts_at > $2::timestamptz')
    const firstJoin = src('src/server/modules/users/first-join.ts')
    expect(firstJoin).toContain('s.starts_at > $2::timestamptz')
    expect(firstJoin).toContain('max(d.ends_at) FROM event_days d WHERE d.event_id = e.id) > $2::timestamptz')
    const sweep = src('src/server/modules/bookings/sweep.ts')
    expect(sweep).toContain('hold_expires_at < $1::timestamptz')
    const status = src('src/server/modules/payments/order-status.ts')
    expect(status).toContain('r.hold_expires_at > $4::timestamptz')
    const topay = src('src/server/modules/payments/to-pay.ts')
    expect(topay).toContain('r.hold_expires_at > $2::timestamptz')
    const holds = src('src/server/modules/payments/holds.ts')
    expect(holds).toContain('now = Date.now()')
    const signups = src('src/server/modules/events/signups.ts')
    expect(signups).toContain('businessNow().getTime()) : null')
    const offerings = src('src/server/modules/schedule/offerings.ts')
    expect(offerings).toContain('if (startsAt.getTime() <= businessNow().getTime()) throw fail.badRequest')
  })
})
