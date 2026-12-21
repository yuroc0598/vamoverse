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

  it('iOS and Web call the same four action keys primary and nothing else', () => {
    expect(swiftKeys.sort()).toEqual(['checkout', 'gotIt', 'iRefunded', 'pay'])
    const known = ['pay', 'iPaid', 'gotIt', 'iRefunded', 'remind', 'checkout', 'letGo', 'changeMethod', 'changePaid', 'markNotPaid']
    const commands: Record<string, string> = {
      pay: 'orders.payByCard', iPaid: 'orders.markSent', gotIt: 'orders.markPaid', iRefunded: 'bookings.refundSent', remind: 'money.remind',
      checkout: 'bookings.checkout', letGo: 'checkout.letGo', changeMethod: 'bookings.changeMethod', changePaid: 'bookings.changePaid', markNotPaid: 'bookings.markNotPaid',
    }
    for (const key of known) expect(ledgerActionIsPrimary({ key, command: commands[key], input: {} })).toBe(swiftKeys.includes(key))
  })

  it('the shared row action defaults to quiet and only the Money row opts in', () => {
    expect(components).toContain('var emphasis = Emphasis.standard')
    expect(components).toContain('case .primary: barButton(action).buttonStyle(AppActionStyle(role: .primary))')
    expect(components).toContain('case .secondary: barButton(action).buttonStyle(AppActionStyle(role: .secondary))')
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
    expect(rowView).toContain('if row.group == true {\n            EPIconSlot(symbol: "person.2", style: .circle, size: size)\n        } else if let photo = row.photoUrl, !photo.isEmpty {')
    expect(rowView).toContain('EPIconSlot(symbol: "person", style: .circle, size: size)')
    const identity = rowView.slice(rowView.indexOf('struct MoneyIdentity: View'))
    expect(identity).toContain('struct MoneyIdentity: View')
    expect(identity).not.toContain('row.kind == "registration"')
    expect(rowView).toContain('row.kind == "registration" && !row.title.isEmpty ? row.title')
    expect(model).toContain('public let group: Bool?')
    expect(rowView).toContain('row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title')
    expect(rowView).not.toContain('photoUrl: nil')
    expect(rowView).not.toMatch(/components\(separatedBy: " · "\)/)
  })

  it('lets line one wrap to two lines as in the r7 mock and keeps the whole label available to VoiceOver', () => {
    expect(rowView).toContain('Text(heading).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(2)')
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

  it('stacks the occurrence date, the optional method and the long status as separate lines, with the short status above the amount, without month headings', () => {
    expect(model).toContain('public let dateText: String?')
    expect(rowView).toContain('row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText')
    expect(rowView).toContain('compactLabel(row.label)')
    expect(rowView).toContain('if label == "Waiting for payment" { return "Waiting" }')
    expect(rowView).toContain('let fullStatus = compactLabel(row.label) == row.label ? "" : row.label')
    expect(rowView).toContain('ForEach(Array(detailLines.enumerated()), id: \\.offset) { _, line in\n                    Text(line).font(.caption).epText(.secondary).lineLimit(1)')
    expect(rowView).toContain('Text(compactLabel(row.label)).font(.caption.weight(.semibold)).epText(.secondary).lineLimit(2).multilineTextAlignment(.trailing)')
    expect(rowView).toContain('if isPending {\n                MoneyRowActionBar(row: row, reload: reload)')
    expect(screen).not.toContain('Section(month.monthText)')
    expect(screen).toContain('ForEach(snapshot.completed) { month in')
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
    expect(rowView).toContain('.accessibilityLabel(Text(verbatim: isPending ? pendingAmountSpeech : row.amountText))')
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
    expect(bar).toContain('.buttonStyle(.borderedProminent)')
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
})

describe('Money r6 native shell and totals', () => {
  const entry = swift('HowIGetPaidScreen.swift')
  const money = swift('MoneyScreen.swift')
  const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')

  it('mounts the Emerald screen with the totals and the selector on green and the ledger on the white sheet', () => {
    expect(screen).toContain('EPScreen(controls: {')
    expect(screen).toContain('if let totals = ledger.totals(selection) {')
    expect(screen).toContain('MoneyTotalsStrip(segment: selection, totals: totals)')
    expect(screen).toContain('Text(VamoFormat.money(cents)).font(.system(size: amountSize, weight: .bold).monospacedDigit()).epText(.primary)')
    expect(screen).toContain('.refreshable { await refresh() }')
    expect(screen).toContain('MoneyLedgerRowView(row: row, isPending: true, reload: refresh, open: { detail = MoneyPaymentDetailID(id: $0) }, highlighted: highlightId == row.id).epRow().id(row.id)')
    expect(screen).toContain('MoneyLedgerRowView(row: row, isPending: false, reload: refresh, open: { detail = MoneyPaymentDetailID(id: $0) }, highlighted: highlightId == row.id).epRow().id(row.id)')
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

  it('draws pending amounts borderless in ink, keeping the signed text and the spoken Pending label (v63 UX target)', () => {
    expect(rowView).toContain('.font(.subheadline.weight(.semibold).monospacedDigit())\n            .epText(.primary)')
    expect(rowView).not.toContain('.epText(.number)')
    expect(rowView).not.toContain('StrokeStyle(lineWidth: 1, dash:')
    expect(rowView).not.toContain('RoundedRectangle(cornerRadius: 5)')
    expect(rowView).toContain('pendingAmountSpeech')
    expect(rowView).not.toContain('listRowSeparatorLeading')
  })

  it('reads the hero totals from the accepted ledger only, never from the rows on screen', () => {
    expect(model).toContain('public func totals(_ segment: MoneyLedgerSegment) -> MoneyTotals?')
    expect(model).toContain('guard first == .ready, let snapshot else { return nil }')
    expect(model).toContain('guard older == .ready, snapshot.nextBefore == nil else { return nil }')
    expect(model).toContain('return snapshot.pendingIncomplete ? nil : MoneyTotals(snapshot.pending)')
  })
})
