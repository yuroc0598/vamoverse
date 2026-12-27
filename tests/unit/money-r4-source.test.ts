import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { ledgerActionIsPrimary } from '@/app/(app)/money/money-ledger-row-data'

const swift = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const screen = swift('MoneyLedgerScreen.swift')
const rowView = swift('MoneyLedgerRowView.swift')
const components = swift('Components.swift')

describe('Money iOS selector source contract', () => {
  it('keeps the custom selector, now in the foundation segmented look, Completed first then Pending', () => {
    expect(screen).not.toContain('Picker("Money"')
    expect(screen).not.toContain('.pickerStyle(.segmented)')
    expect(screen).toContain('MoneySegmentBar(selection:')
    expect(screen).toContain('options: [MoneyLedgerSegment.completed, .pending].map { ($0, $0.title) }')
  })

  it('marks the chosen tab selected for accessibility and keeps the stable identifiers', () => {
    expect(screen).toContain('EPSegmented(selection: $selection')
    expect(screen).toContain('label: "Money", identifier: "money.segment", optionIdentifier: { "money.segment.\\($0.rawValue)" }')
    expect(screen).not.toContain('CalendarPalette')
  })

  it('still counts a tap as an explicit segment choice, so the default and refresh rules are untouched', () => {
    expect(screen).toContain('MoneySegmentBar(selection: Binding(get: { selection }, set: { segmentChosen = true; selection = $0 }))')
    expect(screen).toContain('@State private var selection = MoneyLedgerSegment.pending')
  })
})

describe('Money action emphasis is Money-only and matches Web', () => {
  const swiftKeys = /let emphasis: RowAction\.Emphasis = \[([^\]]+)\]\.contains\(action\.key\) \? \.primary : \.secondary/.exec(swift('MoneyRowActions.swift'))?.[1]
    .split(',').map((key) => key.trim().replace(/"/g, '')) ?? []

  it('iOS and Web call the same five action keys primary and nothing else', () => {
    expect(swiftKeys.sort()).toEqual(['checkout', 'gotIt', 'iRefunded', 'pay', 'tryAgain'])
    const known = [...(/"pay", "tryAgain", [^\n]+/.exec(readFileSync('backend/app/domains/payments/types.py', 'utf8'))?.[0] ?? '').matchAll(/"(\w+)"/g)].map(([, key]) => key!)
    expect(known).toEqual(expect.arrayContaining(['pay', 'tryAgain', 'iPaid', 'gotIt', 'iRefunded', 'remind', 'checkout', 'letGo', 'changeMethod', 'changePaid', 'markNotPaid']))
    for (const key of known) expect(ledgerActionIsPrimary({ key, request: { method: 'POST', path: '/v1/x', body: {} } })).toBe(swiftKeys.includes(key))
  })

  it('the shared row action defaults to quiet and only the Money row opts in', () => {
    expect(components).toContain('var emphasis = Emphasis.standard')
    expect(components).toContain('case .primary:')
    expect(components).toContain('if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .primary)) }')
    expect(components).toContain('else { barButton(action).buttonStyle(AppActionStyle(role: .primary)) }')
    expect(components).toContain('case .secondary:')
    expect(components).toContain('if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .secondary)) }')
    expect(components).toContain('else { barButton(action).buttonStyle(AppActionStyle(role: .secondary)) }')
    const users = ['MoneyLedgerRowView.swift', 'MoneyRowActions.swift', 'HowIGetPaidScreen.swift', 'CalendarTodoHost.swift', 'TodoSection.swift', 'InboxScreens.swift', 'PaymentViews.swift'].filter((file) => swift(file).includes('emphasis:'))
    expect(users).toEqual(['MoneyRowActions.swift'])
  })
})

describe('Money iOS row and footer source contract', () => {
  const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')

  it('reads the activity and the counterparty photo from the server row, never from a name', () => {
    expect(model).toContain('public let what: String?')
    expect(model).toContain('public let photoUrl: String?')
    expect(rowView).toContain('MoneyIdentity(row: row, size: 32)')
    expect(rowView).toContain('Avatar(name: row.person, photoUrl: photo, size: size)')
    expect(rowView).toContain('} else if row.group == true {\n            kindCircle("group_lesson", symbol: "person.2.fill")')
    expect(rowView).toContain('private var initialsCircle: some View')
    const identity = rowView.slice(rowView.indexOf('struct MoneyIdentity: View'))
    expect(identity).toContain('struct MoneyIdentity: View')
    expect(rowView).toContain('!row.title.isEmpty ? row.title : (row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title)')
    expect(model).toContain('public let group: Bool?')
    expect(rowView).toContain('row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title')
    expect(rowView).not.toContain('photoUrl: nil')
    expect(rowView).not.toMatch(/components\(separatedBy: " · "\)/)
  })

  it('never cuts line one and keeps the whole label available to VoiceOver', () => {
    expect(rowView).toContain('Text(heading).font(.system(size: 16, weight: .medium)).epText(.primary)')
    expect(rowView).not.toMatch(/Text\(heading\)[^\n]*lineLimit/)
    expect(rowView).toContain('.accessibilityElement(children: .combine)')
  })

  it('no longer shows Last 30 days or Receipts in the Money footer, while the report and receipts screens remain', () => {
    expect(screen).not.toContain('Receipts')
    expect(screen).not.toContain('last30Days')
    expect(screen).not.toContain('AppLink.payments')
    const money = readFileSync('ios-native/Vamoverse/MoneyScreen.swift', 'utf8')
    expect(money).toContain('struct YouGetPaidList')
    expect(money).toContain('YouPayList()')
  })

  it('stacks date, method, status and reminder lines with the caption only where the mock shows it', () => {
    expect(model).toContain('public let dateText: String?')
    expect(rowView).toContain('row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText')
    expect(rowView).toContain('if let status = statusLine { lines.append(status) }')
    expect(rowView).toContain('if row.label.hasPrefix("To pay ") { return String(row.label.dropFirst("To pay ".count)) }')
    expect(rowView).toContain('if row.label == "To pay" || row.label == "Waiting for payment" { return nil }')
    expect(rowView).toContain('if isPending, let reminded = row.remindedText, !reminded.isEmpty { lines.append(reminded) }')
    expect(rowView).toContain('ForEach(Array(detailLines.enumerated()), id: \\.offset) { _, line in\n                    Text(line).font(.system(size: 13)).epText(.secondary).lineLimit(1)')
    expect(rowView).toContain('guard !isPending else { return nil }')
    expect(rowView).toContain('if row.label.hasPrefix("Refunded to ") || row.label == "Refunded" { return "Refunded" }')
    expect(rowView).toContain('if row.label == "Received" { return "Paid" }')
    expect(rowView).toContain('if let caption {\n                Text(caption).font(.caption.weight(.semibold)).epText(.secondary).lineLimit(2).multilineTextAlignment(.trailing)')
    expect(rowView).toContain('if isPending {\n                MoneyRowActionBar(row: row, reload: reload)')
    expect(screen).not.toContain('Section(month.monthText)')
    expect(screen).toContain('ForEach(snapshot.completed) { month in')
  })

  it('badges an open amount with sign and figure together under one dashed line', () => {
    expect(rowView).toContain('PastFlowMark(income: row.amountCents >= 0, expense: row.amountCents < 0, pending: isPending, ring: false)')
    expect(rowView).toContain('.overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(EP.readable, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))')
    expect(rowView).toContain('if row.side != "receive" { return "To pay \\(VamoFormat.money(abs(row.amountCents)))" }')
  })
})

describe('Money iOS already shows initials until a photo decodes and keeps the true minus', () => {
  const shell = readFileSync('ios-native/Vamoverse/MeScreen.swift', 'utf8')
  const chatLook = readFileSync('ios-native/Vamoverse/ChatLook.swift', 'utf8')
  const avatar = shell.slice(shell.indexOf('struct Avatar: View'), shell.indexOf('@MainActor @Observable\nfinal class PhotoCache'))
  const fixture = readFileSync('ios-native/VamoKit/Tests/VamoKitTests/Fixtures/money.ledger.read-states.json', 'utf8')

  it('draws the row portrait through the shared Avatar, with the server photo path and a circle (no corner)', () => {
    expect(avatar).toContain('var corner: CGFloat? = nil')
    expect(chatLook).toContain('return Circle().path(in: rect)')
  })

  it('shows the initials circle whenever no decoded image is available, and swaps in the photo only once it is decoded', () => {
    expect(avatar).toContain('if let url, let image = shown(for: url) {')
    expect(avatar).toContain('Image(uiImage: image).resizable().scaledToFill().frame(width: size, height: size).clipped()')
    expect(avatar).toContain('} else {\n                placeholder.frame(width: size, height: size)\n            }')
    expect(avatar).toContain('Text(initials).font(.system(size: size * 0.36, weight: .semibold))')
    expect(avatar).toContain('guard let url else { return }')
    expect(avatar).toContain('if let image = await PhotoCache.shared.load(url) { loaded = EpochTagged((url, image), epoch: epoch) }')
    expect(avatar).toContain('.accessibilityHidden(true)')
  })

  it('prints the amount unchanged, so the real U+2212 from the server reaches the screen and the speech label', () => {
    expect(rowView).toContain('Text(row.amountText)')
    expect(rowView).not.toMatch(/amountText[^\n]*(replacingOccurrences|replacing\()/)
    expect(rowView).toContain('.accessibilityLabel(Text(verbatim: isPending ? pendingSpeech : row.amountText))')
    expect(rowView).toContain('case "−", "-": "Pending minus \\(row.amountText.dropFirst())"')
  })

  it('decodes the recorded ledger fixture with a real U+2212 in its debit amounts', () => {
    const debits = [...fixture.matchAll(/"amountText":\s*"([^"]+)"/g)].map((m) => m[1]).filter((t) => t.startsWith('\u2212'))
    expect(debits.length).toBeGreaterThan(0)
    for (const text of debits) expect(text.codePointAt(0)).toBe(0x2212)
  })
})

describe('Money iOS app action style source contract', () => {
  const components = readFileSync('ios-native/Vamoverse/Components.swift', 'utf8')
  const style = components.slice(components.indexOf('struct AppActionStyle'), components.indexOf('struct KeypadField'))
  const bar = components.slice(components.indexOf('struct RowActionBar'), components.indexOf('struct AppActionStyle'))

  it('draws an 8 pt continuous rounded rectangle at 44 pt minimum height and width', () => {
    expect(style).toContain('static let cornerRadius: CGFloat = 8')
    expect(style).toContain('static let minimumSize: CGFloat = 44')
    expect(style).toContain('RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)')
    expect(style).toContain('.frame(minWidth: Self.minimumSize, minHeight: Self.minimumSize)')
    expect(style).not.toMatch(/\.frame\([^)]*\bheight:/)
    expect(style).toContain('.contentShape(shape)')
  })

  it('uses white on Deep Sage for the light primary and a 1 pt accent outline on a white face for the light secondary', () => {
    expect(style).toContain('static let navy = EP.green')
    expect(style).toContain('light ? Self.navy : Color.primary')
    expect(style).toContain('light ? Color.white : Color(.systemBackground)')
    expect(style).toContain('let face: Color = light ? Color.white : Color.clear')
    expect(style).toContain('.background(role == .primary ? fill : face, in: shape)')
    expect(style).toContain('if role == .secondary { shape.strokeBorder(accent, lineWidth: 1) }')
    expect(style).toContain('CalendarPalette.accent')
  })

  it('keeps the pressed and disabled looks, and never reads or recolors a button role', () => {
    expect(style).toContain('.opacity(configuration.isPressed ? 0.7 : (enabled ? 1 : 0.5))')
    expect(style).not.toContain('configuration.role')
    expect(style).not.toContain('Color.red')
  })

  it('sends any action that has a ButtonRole through the plain bar presentation, so destructive and cancel actions never get the new style', () => {
    expect(bar).toContain('if action.role != nil {\n                barButton(action)\n            } else {\n                switch action.emphasis {')
    expect(bar.indexOf('if action.role != nil')).toBeLessThan(bar.indexOf('AppActionStyle(role: .primary)'))
    expect(bar).toContain('Button(action.label, role: action.role) { start(action) }')
    expect(bar).toContain('.buttonStyle(.bordered)')
  })

  it('applies only to the bar’s primary and secondary emphasis, leaving standard, menu, alerts and inline confirmation as they were', () => {
    expect(bar).toContain('case .standard: barButton(action)')
    expect(bar).toContain('Button(confirm.yes, role: confirm.role) { inline = nil; run(action) }')
    expect(bar).toContain('.buttonStyle(EPProminent())')
    expect(bar).toContain('.buttonStyle(.bordered)')
    expect(bar).toContain('Text("More").lineLimit(1).fixedSize()')
    expect(components).not.toContain('AccentOutlineButtonStyle')
  })

  it('is the one style Calendar To do actions, its inline confirm and its Back also use, with no second To do style left in that file', () => {
    const todo = readFileSync('ios-native/Vamoverse/TodoSection.swift', 'utf8')
    expect(todo).toContain('.buttonStyle(AppActionStyle(role: action.style == "primary" ? .primary : .secondary))')
    expect(todo).toContain('Button(confirm.confirmLabel) { Task { await run(action) } }\n                        .buttonStyle(AppActionStyle(role: .primary))')
    expect(todo).toContain('Button("Back") { confirming = nil }\n                        .buttonStyle(AppActionStyle(role: .secondary))')
    expect(todo).not.toContain('TodoActionStyle')
    expect(todo).not.toContain('.bordered')
    for (const id of ['todo.\\(card.kind).\\(action.key)', 'todo.confirm.yes', 'todo.confirm.back']) expect(todo).toContain(id)
    expect(todo).toContain('.disabled(busy)')
  })

  it('has exactly two consumers of the shared style in app sources: the row action bar and the To do card', () => {
    const files = ['Components.swift', 'TodoSection.swift', 'CalendarAgendaLook.swift', 'ChatLook.swift', 'MoneyLedgerRowView.swift', 'CalendarAgendaViews.swift', 'EventSignup.swift', 'ManageSessionScreen.swift', 'StudentScreen.swift']
    const users = files.filter((file) => readFileSync(`ios-native/Vamoverse/${file}`, 'utf8').replace(/struct AppActionStyle[\s\S]*?\n}\n/, '').includes('AppActionStyle('))
    expect(users.sort()).toEqual(['Components.swift', 'TodoSection.swift'])
  })

  it('leaves the separately styled Chat request buttons on the existing look, and keeps that style defined for them', () => {
    const chat = readFileSync('ios-native/Vamoverse/ChatLook.swift', 'utf8')
    const agenda = readFileSync('ios-native/Vamoverse/CalendarAgendaLook.swift', 'utf8')
    expect(chat).toContain('content.buttonStyle(TodoActionStyle(primary: primary))')
    expect(agenda).toContain('struct TodoActionStyle: ButtonStyle')
  })

  it('renders Money pills (green pay, mint secondary) only when the bar opts in', () => {
    expect(bar).toContain('var moneyPills = false')
    expect(bar).toContain('if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .primary)) }')
    expect(bar).toContain('if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .secondary)) }')
    expect(components).toContain('struct MoneyPillStyle: ButtonStyle')
    expect(components).toContain('.background(Capsule().fill(role == .primary ? EP.green : Color(hex: 0xE8F1EC)))')
    const ledger = readFileSync('ios-native/Vamoverse/MoneyRowActions.swift', 'utf8')
    expect(ledger).toContain('RowActionBar(actions: actions, inlineLimit: includeMessage ? 3 : 2, moneyPills: true)')
  })
})

describe('Money r6 native shell and totals', () => {
  const entry = swift('HowIGetPaidScreen.swift')
  const money = swift('MoneyScreen.swift')
  const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')

  it('mounts the Emerald screen with the totals and the selector on green and the ledger on the white sheet', () => {
    expect(screen).toContain('EPScreen(controls: {')
    expect(screen).toContain('if let totals = ledger.totals(selection) {')
    expect(screen).toContain('MoneyTotalsStrip(segment: selection, totals: totals, prepaidLeft: prepaidTotal, isProvider: session.account?.isProvider ?? false)')
    expect(screen).toContain('Text(VamoFormat.money(cents)).font(.system(size: amountSize, weight: .bold).monospacedDigit()).epText(.primary)')
    expect(screen).toContain('.refreshable { await refresh() }')
    expect(screen).toContain('MoneyLedgerRowView(row: row, isPending: true, reload: refresh, open: { _ in detail = MoneyPaymentDetailID(row) }, highlighted: highlightId == row.id, creditsLeft: prepaidByPurchase[row.ref]).epRow().id(row.id)')
    expect(screen).toContain('MoneyLedgerRowView(row: row, isPending: false, reload: refresh, open: { _ in detail = MoneyPaymentDetailID(row) }, highlighted: highlightId == row.id, creditsLeft: prepaidByPurchase[row.ref]).epRow().id(row.id)')
  })

  it('hides a zero receive box for non-teachers and shows prepaid as a box then', () => {
    expect(screen).toContain('let hideReceive = !isProvider && totals.receiveCents == 0')
    expect(screen).toContain('if !hideReceive { cell(labels.receive, totals.receiveCents, income: true) }')
    expect(screen).toContain('if let prepaidCount, prepaidCount > 0 { countCell(prepaidCount) }')
  })

  it('signs each money box and splits refunds the coach sent back out of Paid', () => {
    expect(screen).toContain('PiggyBankIcon(size: 17).foregroundStyle(EP.green)')
    expect(screen).toContain('Text("💸").font(.system(size: amountSize)).accessibilityHidden(true)')
    expect(screen).toContain('"\\(labels.pay), incl. \\(VamoFormat.money(totals.refundedCents)) refunded"')
  })

  it('leaves reported and scheduled pay rows out of To pay, and names the scheduled sum', () => {
    expect(model).toContain('if pending && row.side == "pay" && (row.state == "sent" || row.chargeAt != nil) {')
    expect(model).toContain('MoneyTotals(snapshot.pending, pending: true)')
    expect(screen).toContain('"\\(labels.pay) · \\(VamoFormat.money(totals.scheduledCents)) more is scheduled"')
  })

  it('puts How you get paid at the top of the white sheet for the ledger and keeps the old strip above the report and receipts views', () => {
    expect(screen).toContain('HowIGetPaidEntry(host: entryHost, embedded: true).epRow()')
    expect(money).toContain('MoneyLedgerScreen(entryHost: isProvider ? host : nil, focusRef: focusRef)')
    expect(money).toContain('if isProvider, !showsLedger { HowIGetPaidEntry(host: host) }')
    expect(entry).toContain('var embedded = false')
    expect(entry).toContain('.accessibilityIdentifier("money.howIGetPaid")')
    const link = entry.slice(entry.indexOf('private var entryLink'), entry.indexOf('struct HowIGetPaidScreen'))
    expect(link).toContain('if !embedded {')
    expect(link).not.toContain('epText(.accent)')
  })

  it('draws pending amounts with a dashed outline in ink, keeping the signed text and the spoken Pending label (family UX sm.md v2 §1-2)', () => {
    expect(rowView).toContain('.font(.system(size: 13, weight: .bold).monospacedDigit())\n            .epText(.primary)')
    expect(rowView).not.toContain('.epText(.number)')
    expect(rowView).toContain('RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(EP.readable, style: StrokeStyle(lineWidth: 1, dash: [5, 4]))')
    expect(rowView).toContain('pendingAmountSpeech')
    expect(rowView).not.toContain('listRowSeparatorLeading')
  })

  it('reads the hero totals from the accepted ledger only, never from the rows on screen', () => {
    expect(model).toContain('public func totals(_ segment: MoneyLedgerSegment) -> MoneyTotals?')
    expect(model).toContain('guard first == .ready, let snapshot else { return nil }')
    expect(model).toContain('guard older == .ready, snapshot.nextBefore == nil else { return nil }')
    expect(model).toContain('return snapshot.pendingIncomplete ? nil : MoneyTotals(snapshot.pending, pending: true)')
  })
})
