import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'
import { ledgerActionIsPrimary } from '@/app/(app)/money/money-ledger-row-data'

const swift = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const screen = swift('MoneyLedgerScreen.swift')
const rowView = swift('MoneyLedgerRowView.swift')
const components = swift('Components.swift')

describe('Money iOS selector source contract', () => {
  it('replaces the stock picker with the underline tabs, Completed first then Pending', () => {
    expect(screen).not.toContain('Picker("Money"')
    expect(screen).not.toContain('.pickerStyle(.segmented)')
    expect(screen).toContain('MoneySegmentBar(selection:')
    expect(screen).toContain('ForEach([MoneyLedgerSegment.completed, .pending], id: \\.self)')
  })

  it('marks the chosen tab selected for accessibility and keeps stable identifiers and 44pt targets', () => {
    expect(screen).toContain('.accessibilityAddTraits(selected ? .isSelected : [])')
    expect(screen).toContain('.accessibilityIdentifier("money.segment")')
    expect(screen).toContain('.accessibilityIdentifier("money.segment.\\(segment.rawValue)")')
    expect(screen).toContain('.accessibilityLabel("Money")')
    expect(screen).toContain('minHeight: 44')
    expect(screen).toContain('.frame(height: 2)')
  })

  it('still counts a tap as an explicit segment choice, so the default and refresh rules are untouched', () => {
    expect(screen).toContain('MoneySegmentBar(selection: Binding(get: { selection }, set: { segmentChosen = true; selection = $0 }))')
    expect(screen).toContain('@State private var selection = MoneyLedgerSegment.pending')
  })
})

describe('Money action emphasis is Money-only and matches Web', () => {
  const swiftKeys = /let emphasis: RowAction\.Emphasis = \[([^\]]+)\]\.contains\(action\.key\) \? \.primary : \.secondary/.exec(rowView)?.[1]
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
    expect(components).toContain('case .primary: barButton(action).buttonStyle(.borderedProminent).tint(.primary)')
    expect(components).toContain('case .secondary: barButton(action).buttonStyle(AccentOutlineButtonStyle())')
    const users = ['MoneyLedgerRowView.swift', 'HowIGetPaidScreen.swift', 'CalendarTodoHost.swift', 'TodoSection.swift', 'InboxScreens.swift', 'PaymentViews.swift'].filter((file) => swift(file).includes('emphasis:'))
    expect(users).toEqual(['MoneyLedgerRowView.swift'])
  })
})

describe('Money iOS row and footer source contract', () => {
  const model = readFileSync('ios-native/VamoKit/Sources/VamoKit/MoneyLedger.swift', 'utf8')

  it('reads the activity and the counterparty photo from the server row, never from a name', () => {
    expect(model).toContain('public let what: String?')
    expect(model).toContain('public let photoUrl: String?')
    expect(rowView).toContain('Avatar(name: row.person, photoUrl: row.photoUrl, size: 28)')
    expect(rowView).toContain('row.what.flatMap { $0.isEmpty ? nil : $0 } ?? row.title')
    expect(rowView).not.toContain('photoUrl: nil')
    expect(rowView).not.toMatch(/components\(separatedBy: " · "\)/)
  })

  it('keeps line one on a single line and the whole label available to VoiceOver', () => {
    expect(rowView).toContain('Text(heading).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)')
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

  it('writes line two from the one occurrence date, the optional method and the short status, without month headings', () => {
    expect(model).toContain('public let dateText: String?')
    expect(rowView).toContain('row.dateText.flatMap { $0.isEmpty ? nil : $0 } ?? row.whenText')
    expect(rowView).toContain('compactLabel(row.label)')
    expect(rowView).toContain('if label == "Waiting for payment" { return "Waiting" }')
    expect(rowView).toContain('Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)')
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
    expect(rowView).toContain('Avatar(name: row.person, photoUrl: row.photoUrl, size: 28)')
    expect(avatar).toContain('var corner: CGFloat? = nil')
    expect(chatLook).toContain('return Circle().path(in: rect)')
  })

  it('shows the initials circle whenever no decoded image is available, and swaps in the photo only once it is decoded', () => {
    expect(avatar).toContain('if let url, let image = shown(for: url) {')
    expect(avatar).toContain('Image(uiImage: image).resizable().scaledToFill()')
    expect(avatar).toContain('} else {\n                placeholder\n            }')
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
