import { readFileSync } from 'fs'
import { describe, expect, it } from 'vitest'

const kit = (name: string) => readFileSync(`ios-native/VamoKit/Sources/VamoKit/${name}`, 'utf8')
const view = (name: string) => readFileSync(`ios-native/Vamoverse/${name}`, 'utf8')
const commands = kit('PlayerCommands.swift')
const pay = kit('PackPay.swift')

describe('iOS pack Buy opens the in-app Pay sheet instead of a web checkout', () => {
  it('quotes methods and buys with an optional method, keeping the legacy no-method checkout path', () => {
    expect(commands).toContain('extension Command where Input == PackageQuoteInput, Output == PackageQuote { public static var packagesQuote: Self { .init("packages.quote") } }')
    expect(commands).toContain('extension Command where Input == PackageBuyInput, Output == PackageBuyResult { public static var packagesBuy: Self { .init("packages.buy") } }')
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
    expect(sheet).toContain('Text("\\(pack.name) with \\(coachFirst)").font(.headline)')
    expect(sheet).toContain('Text(PackText.publicSummary(pack))')
    expect(sheet).toContain('PayOptionPicker(options: quote.payOptions, selection: Binding { method ?? "" } set: { method = $0 })')
    expect(sheet).toContain('method == "card", chosen.processingFeeCents > 0')
    expect(sheet).toContain('Button(PackPay.confirmLabel(method: method, totalCents: chosen?.totalCents ?? pack.priceCents)) { Task { await pay() } }')
    expect(sheet).toContain('.accessibilityIdentifier("packs.pay.confirm")')
    expect(sheet).toContain('case "venmo":')
    expect(sheet).toContain('case "zelle":')
    expect(sheet).toContain('if let url = result.checkoutUrl {')
  })

  it('routes the pro page Buy through the sheet and keeps the visitor guard and row identifiers', () => {
    const provider = view('ProviderScreen.swift')
    expect(provider).toContain('payPack = pack')
    expect(provider).toContain('.sheet(item: $payPack) { pack in')
    expect(provider).toContain('PackPaySheet(pack: pack, coachFirst: providerFirstName(provider.displayName), paid: { await reload() }, checkout: { checkout = HostedPage(url: $0) })')
    expect(provider).not.toContain('session.api.run(.packagesBuy')
    expect(provider).toContain('.accessibilityIdentifier("packs.buy.\\(pack.id)")')
  })
})
