import { readFileSync } from 'fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), usePathname: () => '/messages/cnv_1/settings/report' }))

const { ReportConfirmDialog, ReportReasons } = await import('@/app/(app)/messages/[id]/settings/report/report-reasons')

const read = (path: string) => readFileSync(path, 'utf8')
const settings = read('src/app/(app)/messages/[id]/info/thread-settings.tsx')
const settingsPage = read('src/app/(app)/messages/[id]/settings/page.tsx')
const reportPage = read('src/app/(app)/messages/[id]/settings/report/page.tsx')
const reasons = read('src/app/(app)/messages/[id]/settings/report/report-reasons.tsx')
const noop = () => undefined

describe('the Send report? confirmation', () => {
  const html = renderToStaticMarkup(createElement(ReportConfirmDialog, { sending: false, onConfirm: noop, onBack: noop }))

  it('is a labelled modal dialog with the approved title and body', () => {
    expect(html).toContain('role="dialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('aria-labelledby="group-report-title"')
    expect(html).toContain('aria-describedby="group-report-body"')
    expect(html).toContain('id="group-report-title"')
    expect(html).toContain('>Send report?<')
    expect(html).toContain('id="group-report-body"')
    expect(html).toContain('This sends a report about this group for review. It won’t block anyone.')
  })

  it('has a destructive Report action followed by a secondary Back, with no free-text field', () => {
    const report = html.indexOf('data-log="groupReport.confirm"')
    const back = html.indexOf('data-log="groupReport.back"')
    expect(report).toBeGreaterThan(-1)
    expect(back).toBeGreaterThan(report)
    expect(html).toMatch(/data-log="groupReport\.confirm"[^>]*>Report<\/button>/)
    expect(html).toMatch(/data-log="groupReport\.back"[^>]*>Back<\/button>/)
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('<input')
  })

  it('disables both actions while a report is being sent', () => {
    const sending = renderToStaticMarkup(createElement(ReportConfirmDialog, { sending: true, onConfirm: noop, onBack: noop }))
    expect(sending.match(/disabled=""/g)).toHaveLength(2)
    expect(html).not.toContain('disabled=""')
  })

  it('moves initial focus to Back and closes on Escape and outside taps through onBack only', () => {
    expect(reasons).toMatch(/autoFocus[^>]*data-log="groupReport\.back"/)
    expect(reasons).toContain("event.key === 'Escape'")
    expect(reasons).toContain('event.target === event.currentTarget')
    expect(reasons).toMatch(/event\.key === 'Escape'[\s\S]{0,80}onBack\(\)/)
  })
})

describe('the reason screen', () => {
  const html = renderToStaticMarkup(createElement(ReportReasons, { viewer: 'usr_1', threadId: 'cnv_1', settingsHref: '/messages/cnv_1/settings', verifiedBy: 'req_1' }))

  it('lists exactly Spam, Harassment and Something else, in order, with no helper text or free text', () => {
    const spam = html.indexOf('>Spam<')
    const harassment = html.indexOf('>Harassment<')
    const other = html.indexOf('>Something else<')
    expect(spam).toBeGreaterThan(-1)
    expect(harassment).toBeGreaterThan(spam)
    expect(other).toBeGreaterThan(harassment)
    expect(html.match(/<button/g)).toHaveLength(3)
    expect(html).toContain('data-log="groupReport.reason.spam"')
    expect(html).toContain('data-log="groupReport.reason.harassment"')
    expect(html).toContain('data-log="groupReport.reason.other"')
    expect(html).not.toContain('<textarea')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('role="dialog"')
    expect(html).not.toContain('role="alert"')
  })
})

describe('the Settings row', () => {
  it('shows Report only from the server flag, as a link above Leave, for groups only', () => {
    expect(settings).toContain('canReport = false')
    expect(settings).toContain('if (group && canReport) actions.push(')
    const gate = settings.slice(settings.indexOf('if (group && canReport)'), settings.indexOf('\n', settings.indexOf('if (group && canReport)')))
    expect(gate).not.toMatch(/canLeave|leaveReason|coach|adult|admin/)
    expect(gate).toContain('/settings/report')
    expect(gate).toContain('prefetch={false}')
    expect(gate).toContain('data-log="chatInfo.reportGroup"')
    expect(gate).not.toContain('<Flag')
    expect(settings.indexOf('key="report-group"')).toBeLessThan(settings.indexOf('<AdultLeave'))
    expect(settings.indexOf('key="report-group"')).toBeLessThan(settings.indexOf('key="leave"'))
  })

  it('is the existing jade-bordered outline with a red centered label and no icon', () => {
    expect(settings).toContain("const reportOutline = cn(epButton({ surface: 'sheet', variant: 'outline' }), 'w-full text-emerald-pearl-alert-red')")
  })

  it('takes the flag straight from the members response and nothing else', () => {
    expect(settingsPage).toContain('canReport={info.canReportGroup}')
    expect(settingsPage.match(/\bcanReport\b/g)).toHaveLength(1)
    expect(settingsPage.match(/canReportGroup/g)).toHaveLength(1)
  })

  it('leaves the 1:1 Report and the group Leave exactly as they were', () => {
    expect(settings).toContain("if (!group) actions.push(<li key=\"report\"><button type=\"button\" className={cn(destructive, 'gap-3')} disabled={pending} data-log=\"chatInfo.report\"")
    expect(settings).toContain("send(reportThread, { path: { threadId }, body: {}, headers: session })")
    expect(settings).toContain("else if (group && canLeave) actions.push(<li key=\"leave\">")
    expect(settings).toContain("send(leaveThread, { path: { threadId }, headers: session })")
    expect(settings).toContain('if (adult.controls.leave) actions.push(<li key="leave"><AdultLeave scope={adult.scope} /></li>)')
  })
})

describe('the reason route and its wiring', () => {
  it('reads the authoritative caller flag and goes back to Settings when it is false', () => {
    expect(reportPage).toContain("ask(listThreadMembers, { path: { threadId: id } })")
    expect(reportPage).toContain('if (!info.canReportGroup) redirect(settingsHref)')
    expect(reportPage).not.toMatch(/messages\.read|messages\.report|canLeave|leaveReason/)
  })

  it('submits only messages.reportGroup, never through choose or ask, and never auto-retries', () => {
    expect(reasons).toContain("send(reportThreadGroup, { path: { threadId: input.threadId }, body: { reason: input.reason } }")
    expect(reasons.match(/send\(/g)).toHaveLength(1)
    expect(reasons).not.toMatch(/from '@\/lib\/client\/(ask|choose)'/)
    expect(reasons).not.toMatch(/\bask\(|\bchoose\(/)
    expect(reasons).not.toMatch(/setTimeout|setInterval|while \(|for \(let|retry\(/)
    expect(reasons).toContain('if (inFlight.current || !canSendGroupReport(state) || state.reason === null) return')
  })

  it('binds a settled result to a generation that is advanced at commit time by a layout effect keyed by path, account and thread', () => {
    const body = reasons.slice(reasons.indexOf('const confirm = async'), reasons.indexOf('const locked'))
    expect(reasons).toContain('const [gate] = useState(createViewGate)')
    expect(reasons).toMatch(/useLayoutEffect\(\(\) => \{\s*gate\.advance\(\)\s*return \(\) => gate\.advance\(\)\s*\}, \[gate, pathname, viewer, threadId\]\)/)
    expect(reasons.match(/useLayoutEffect\(/g)).toHaveLength(1)
    expect(reasons).not.toMatch(/mounted|view\.current|live\./)
    expect(body).toContain('const current = gate.capture()')
    expect(body.indexOf('const current = gate.capture()')).toBeLessThan(body.indexOf('await settleGroupReport('))
    expect(body).toContain('await settleGroupReport(')
    expect(body).toContain('threadId, state.reason, current, {')
    expect(body.match(/router\.push\(/g)).toHaveLength(1)
    expect(body.match(/router\.refresh\(/g)).toHaveLength(1)
    expect(body.match(/toast\.success\(/g)).toHaveLength(1)
    expect(body).not.toMatch(/\bif \(outcome/)
    expect(reportPage).toContain('<ReportReasons key={`${actor.userId}:${id}`} viewer={actor.userId} threadId={id}')
  })

  it('unlocks a refused submission only when the server renders the page again', () => {
    expect(reasons).toContain("dispatch({ type: 'verified' })")
    expect(reasons).toMatch(/useEffect\(\(\) => \{\s*dispatch\(\{ type: 'verified' \}\)\s*\}, \[verifiedBy\]\)/)
    expect(reportPage).toContain("(await headers()).get('x-request-id') ?? ''")
    expect(reportPage).toContain('verifiedBy={verifiedBy}')
  })

  it('returns focus to the reason row after Back and shows Back to Settings only after an unknown outcome', () => {
    expect(reasons).toContain('rows.current[state.returnTo]?.focus()')
    expect(reasons).toContain("state.notice === 'unknown' && (")
    expect(reasons).toContain('groupReport.toSettings')
  })
})
