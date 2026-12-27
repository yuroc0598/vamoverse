import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const view = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const commands = kit('PlayerCommands.swift')
const pay = kit('PackPay.swift')

describe('iOS pack Buy opens the in-app Pay sheet instead of a web checkout', () => {
  it('quotes methods and buys with an optional method, keeping the legacy no-method checkout path', () => {
    expect(commands).toContain('extension Call where Input == PackageQuoteInput, Output == PackageQuote { public static var quotePackage: Self { .init(.quotePackage) } }')
    expect(commands).toContain('extension Call where Input == PackageBuyInput, Output == PackageBuyResult { public static var buyPackage: Self { .init(.buyPackage) } }')
    expect(commands).toContain('public let suggestedMethod: PayMethod?')
    expect(commands).toContain('public let payHow: PackPayHow?')
    expect(commands).toContain('public let venmoHandle: String?')
    expect(commands).toContain('public let method: PayMethod?')
    expect(commands).toContain('public let checkoutUrl: URL?')
    expect(commands).toContain('public let message: String?')
    expect(pay).toContain('if method == "cash" { return "Pay at the court" }')
    expect(pay).toContain('if method != nil, method != "card" { return "I’ve sent it" }')
    expect(pay).toContain('return "Pay \\(VamoFormat.money(totalCents))"')
  })

  it('renders the mock pay sheet copy with the method picker, the method blocks and the card fee total', () => {
    const sheet = view('PackPaySheet.swift')
    expect(sheet).toContain('Text(quote.title).font(.headline)')
    expect(sheet).toContain('PayOptionPicker(options: quote.payOptions, selection: Binding { method ?? "" } set: { method = $0 })')
    expect(sheet).toContain('method == "card", chosen.processingFeeCents > 0')
    expect(sheet).toContain('Button(PackPay.confirmLabel(method: method, totalCents: chosen?.totalCents ?? quote.amountCents)) {')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.confirm")')
    expect(sheet).toContain('case "venmo":')
    expect(sheet).toContain('case "zelle":')
    expect(sheet).toContain('if case .pack(_, _, let zone) = source, let pack = offered?.package {')
    expect(sheet).toContain('PackText.useByLine(kinds: pack.kinds, minutes: pack.durationMinutes, validDays: pack.validDays, zone: zone ?? TimeZone.current.identifier)')
    expect(sheet).toContain('case .balance(let pay)')
  })

  it('routes camp and lesson balance pay through the same sheet instead of jumping straight to the hosted checkout', () => {
    const sheet = view('PackPaySheet.swift')
    expect(sheet).toContain('struct BalancePay: Identifiable, Sendable, Equatable {')
    expect(sheet).toContain('enum PaySheetSource: Identifiable, Sendable {')
    expect(sheet).toContain('.payBookingBalance, BookingInput(bookingId: pay.ref, token: pay.token)')
    expect(sheet).toContain('.payRegistrationBalance, RegistrationInput(registrationId: pay.ref, token: pay.token)')
    expect(sheet).toContain('.markBookingSent, MarkSentInput(bookingId: pay.ref, token: pay.token, method: method, seenAmountCents:')
    expect(sheet).toContain('.markRegistrationSent, EventMarkSentInput(registrationId: pay.ref, token: pay.token, method: method, seenAmountCents:')
    expect(sheet).toContain('BalancePayQuote.make(title: detail.payFor?.title(pay.title, item: detail.event.title, covers: pay.covers) ?? pay.title, subtitle: pay.subtitle')
    expect(pay).toContain('public static func make(title: String, subtitle: String?, amountCents: Int, payeeName: String, payByCard: PayByCard?, how: HowToPay?, notice: String? = nil, dayLines: [String]? = nil, terms: String? = nil) -> PaySheetQuote?')
    const money = view('MoneyRowActions.swift')
    expect(money).toContain('paySheet = .balance(BalancePay(title: row.title, subtitle: row.what, kind: kind, ref: row.ref, token: nil, covers: row.covers ?? [row.ref]))')
    expect(money).toContain('.sheet(item: $paySheet) { source in')
    const booking = view('BookingScreen.swift')
    expect(booking).toContain('kind: .bookingBalance, ref: detail.booking.id, token: token')
    expect(booking).toContain('kind: .bookingCheckout, ref: detail.booking.id, token: token')
    const signup = view('EventSignup.swift')
    expect(signup).toContain('paySheet = .balance(BalancePay(title: title, subtitle: subtitle, kind: kind, ref: registrationId, token: token))')
    expect(signup).toContain('private var usesPaySheet: Bool {')
    expect(signup).toContain('entries.allSatisfy { $0.partnerCode == nil && $0.lookingForPartner == nil }')
    expect(signup).toContain('signupPay = EventSignupPay(title: page.event.title, subtitle: names.isEmpty ? nil : names, payeeFirst: first, input: input, signupTerms:')
    expect(signup).toContain('.sheet(item: $signupPay) { pay in')
    expect(signup).toContain('PackPaySheet(source: .signup(pay), paid: {}, checkout: { _ in }) { result in')
    expect(kit('Events.swift')).toContain('extension Call where Input == EventsQuoteInput, Output == EventQuote { public static var quoteEvent: Self { .init(.quoteEvent) } }')
    expect(sheet).toContain('case .signup(let pay):')
    expect(sheet).toContain('.quoteEvent, EventsQuoteInput(eventId: pay.input.eventId, optionId: optionId, playerIds: pay.playerIds)')
    expect(sheet).toContain('.registerForEvent, RegisterInput(eventId: base.eventId, requestId: base.requestId, method: method, photoConsent: base.photoConsent, waiver: base.waiver, entries: base.entries)')
  })

  it('routes the pro page Buy through the sheet and keeps the visitor guard and row identifiers', () => {
    const provider = view('ProviderScreen.swift')
    expect(provider).toContain('payPack = pack')
    expect(provider).toContain('.sheet(item: $payPack) { pack in')
    expect(provider).toContain('PackPaySheet(pack: pack, coachFirst: first, zone:')
    expect(provider).toContain('.first?.timezone, paid: { await reload() }, checkout: { checkout = HostedPage(url: $0) })')
    expect(provider).not.toContain('session.api.run(.buyPackage')
    expect(provider).toContain('.accessibilityIdentifier("packs.buy.\\(pack.id)")')
  })
  it('routes every pay entry through the one shared sheet model with the same title, methods and card fee', () => {
    const sheet = view('PackPaySheet.swift')
    expect(sheet).toContain('Text(quote.title).font(.headline)')
    expect(sheet).toContain('if let subtitle = quote.subtitle {')
    expect(sheet).toContain('Text(VamoFormat.money(quote.amountCents)).font(.title3.bold())')
    expect(sheet).toContain('quote = PackPayQuote.map(packName: pack.name, coachFirst: coachFirst, summary: PackText.publicSummary(pack), priceCents: pack.priceCents, quote: fresh)')
    expect(sheet).toContain('quote = PackPayQuote.mapSignup(title: pay.title, subtitle: pay.subtitle, payeeFirst: pay.payeeFirst, quote: fresh)')
    expect(sheet).toContain('return BalancePayQuote.make(title: detail.payFor?.title(pay.title, item: detail.session.title, covers: pay.covers) ?? pay.title, subtitle: pay.subtitle')
    expect(pay).toContain('public static func map(packName: String, coachFirst: String, summary: String?, priceCents: Int, quote: PackageQuote) -> PaySheetQuote {')
    expect(pay).toContain('public static func mapSignup(title: String, subtitle: String?, payeeFirst: String, quote: EventQuote) -> PaySheetQuote {')
    expect(pay).toContain('public static func make(title: String, subtitle: String?, amountCents: Int, payeeName: String, payByCard: PayByCard?, how: HowToPay?, notice: String? = nil, dayLines: [String]? = nil, terms: String? = nil) -> PaySheetQuote?')
    const entries: [string, string][] = [
      ['ProviderScreen.swift', 'PackPaySheet(pack: pack, coachFirst:'],
      ['PacksScreens.swift', 'paySheet = .pack(pack: pack, coachFirst:'],
      ['MoneyRowActions.swift', 'paySheet = .balance(BalancePay('],
      ['BookingScreen.swift', 'kind: .bookingBalance, ref: detail.booking.id'],
      ['BookingScreen.swift', 'kind: .bookingCheckout, ref: detail.booking.id'],
      ['EventSignup.swift', 'pay(.eventCheckout,'],
      ['EventSignup.swift', 'pay(.eventBalance,'],
      ['EventSignup.swift', 'signupPay = EventSignupPay('],
    ]
    for (const [file, token] of entries) expect(view(file)).toContain(token)
    expect(view('PacksScreens.swift')).not.toContain('session.api.run(.buyPackage')
  })

  it('renders the mock single layout on every dues page: one Pay button into the sheet, no inline method UI', () => {
    const booking = view('BookingScreen.swift')
    expect(booking).toContain('if payRow, let amount = payAmount {')
    expect(booking).toContain('pageButton("Pay \\(VamoFormat.money(amount))", kind: .pay, id: "booking.payBalance")')
    expect(booking).toContain('.accessibilityIdentifier(id)')
    expect(booking).not.toContain('anotherWay')
    const signup = view('EventSignup.swift')
    expect(signup).toContain('if how.payNow {')
    expect(signup).toContain('.accessibilityIdentifier("registration.payBalance")')
    expect(signup).not.toContain('anotherWay')
    const payment = view('PaymentViews.swift')
    expect(payment).toContain('var directPayEnabled = true')
    expect(payment).toContain('if directPayEnabled, !(how.payNow && collapse) && showsIPaid {')
    expect(payment).toContain('if how.payNow && collapse, directPayEnabled, let chosen = order.first {')
    const sheet = view('PackPaySheet.swift')
    expect(sheet).toContain('Text(quote.title).font(.headline)')
    expect(sheet).toContain('Text(VamoFormat.money(quote.amountCents)).font(.title3.bold())')
    expect(sheet).toContain('PayOptionPicker(options: quote.payOptions, selection: Binding { method ?? "" } set: { method = $0 })')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.total")')
    const session = view('SessionScreen.swift')
    expect(session).toContain('.accessibilityIdentifier("book.pay.total")')
    expect(session).toContain('Text("Total \\(VamoFormat.money(chosen.totalCents))").font(.subheadline.weight(.semibold))')
  })
})
