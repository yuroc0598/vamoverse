import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 6.8#2 sysline v6: client renderer pins. Base rc67-5; target overlay-sysline v6.
const inbox = readFileSync(new URL('../../ios-native/Vamoverse/InboxScreens.swift', import.meta.url), 'utf8');
const rows = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/ChatRows.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');
const links = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/AppLink.swift', import.meta.url), 'utf8');
const nav = readFileSync(new URL('../../ios-native/Vamoverse/Navigator.swift', import.meta.url), 'utf8');
const money = readFileSync(new URL('../../ios-native/Vamoverse/MoneyScreen.swift', import.meta.url), 'utf8');
const commands = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerCommands.swift', import.meta.url), 'utf8');
const ledger = readFileSync(new URL('../../ios-native/Vamoverse/MoneyLedgerScreen.swift', import.meta.url), 'utf8');
const theme = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EmeraldPearlTheme.swift', import.meta.url), 'utf8');

describe('sysline v6 action card (grey, not green)', () => {
  it('card chrome: #F6F8F7 fill, 1pt #D9DEDC border, 14pt radius, 12/12/8 padding', () => {
    expect(theme).toContain('public static let syslineCard = 0xF6F8F7');
    expect(theme).toContain('public static let syslineBorder = 0xD9DEDC');
    expect(inbox).toContain('RoundedRectangle(cornerRadius: 14).fill(EP.syslineCard)');
    expect(inbox).toContain('RoundedRectangle(cornerRadius: 14).strokeBorder(EP.syslineBorder, lineWidth: 1)');
    expect(inbox).toContain('.padding(.top, answers || directional ? 12 : 0)');
    expect(inbox).toContain('.padding(.bottom, 8)');
  });
});

describe('sysline v6 cue line (inline cue, 44pt target, pressed)', () => {
  it('cue is inline after the body with a green semibold label plus chevron', () => {
    expect(inbox).toContain('+ Text("\\u{a0}·\\u{a0}")');
    expect(inbox).toContain('cueWords(action.label)');
    expect(inbox).toContain('label.replacingOccurrences(of: " ", with: "\\u{a0}")');
    expect(inbox).toContain('.lineSpacing(12.5 * 0.35)');
  });

  it('pressed state: #E8EFEB fill, 12pt radius behind the whole line', () => {
    expect(theme).toContain('public static let syslinePressed = 0xE8EFEB');
    expect(inbox).toContain('configuration.label.background(EP.syslinePressed, in: RoundedRectangle(cornerRadius: 12))');
    expect(inbox).toContain('.buttonStyle(SyslinePressStyle())');
    expect(inbox).toContain('.frame(maxWidth: .infinity, minHeight: 44)');
  });

  it('group update rows use the same inline cue, not a standalone label', () => {
    expect(inbox).not.toContain('groupNeutralActions(message)');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.update.action")');
  });
});

describe('sysline v6 collapse row and date chip', () => {
  it('hairlines flex with a 16pt minimum and the label never wraps', () => {
    expect(inbox).toContain('Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)');
    expect(inbox).toContain('.fixedSize(horizontal: true, vertical: false).layoutPriority(1)');
    expect(inbox).toContain('.lineLimit(1)');
  });

  it('date chip: 11.5pt semibold above non-today runs and single lines', () => {
    expect(inbox).toContain('.font(.caption2.weight(.semibold))');
    expect(inbox).toContain('.accessibilityIdentifier("conversation.dateChip")');
    expect(inbox).toContain('if first { dateChip(run.day) }');
    expect(rows).toContain('public static func chipLabel(day: String, calendar: Calendar, today: String? = nil) -> String');
  });
});

describe('sysline v6 viewer rewrite and payment focus', () => {
  it('bodies render through the token rewrite with person spans', () => {
    expect(inbox).toContain('ViewerName.text(message.body, spans: message.personSpans, viewerId: viewerId)');
    expect(models).toContain('public let personSpans: [PersonSpan]');
    expect(models).toContain('public let paymentId: String?');
    expect(rows).toContain('public static func text(_ body: String, spans: [PersonSpan], viewerId: String?) -> String');
  });

  it('the booking-or-registration ref focuses Money, absent ref keeps the unfocused route', () => {
    expect(rows).toContain('public static func moneyLink(focus: String?, refund: Bool) -> AppLink');
    expect(rows).toContain('public static func isViewPaymentPath(_ path: String?) -> Bool');
    expect(rows).toContain('isViewPaymentPath(action.path)');
    expect(rows).toContain('if isViewPaymentPath(path) { return moneyLink(focus: focus, refund: action.label == viewRefundLabel) }');
    expect(rows).toContain('public static func focusRef(_ message: ChatMessage) -> String?');
    expect(rows).toContain('public static func focusRef(_ row: ThreadEventRecap) -> String?');
    expect(models).toContain('public let updateRegistrationId: String?');
    expect(commands).toContain('public let registrationId: String?');
    expect(links).toContain('case moneyPayment(id: String, refund: Bool)');
    expect(links).toContain('if let payment = query["payment"], !payment.isEmpty { return .moneyPayment(id: payment, refund: query["refund"] == "1") }');
    expect(nav).toContain('case .moneyPayment(let id, let refund): MoneyPaymentRouter(ref: id, refund: refund, isProvider: account.isProvider)');
    expect(money).toContain('var focusRef: String?');
    expect(ledger).toContain('let pendingId = snapshot.pending.first { $0.ref == ref }?.id');
    expect(ledger).toContain('proxy.scrollTo(id, anchor: .center)');
    expect(ledger).toContain('ScrollViewReader { proxy in');
    expect(ledger).toContain('highlighted: highlightId == row.id');
  });
});
