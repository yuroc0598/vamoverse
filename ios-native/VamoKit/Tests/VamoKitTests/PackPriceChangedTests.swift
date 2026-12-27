import Foundation
import Testing
@testable import VamoKit

struct PackPriceChangedTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("PackPaySheet.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func refusal() -> APIError {
        APIError(code: "conflict", message: "10 lessons now costs $600, not $500. Nothing was bought.", status: 409,
                 details: .object(["reason": .string("amount_changed"), "amountCents": .number(60000)]))
    }

    private static func fresh() throws -> PackageQuote {
        try VamoJSON.decoder().decode(PackageQuote.self, from: Data("""
{"package":{"id":"pkg_1","name":"Ten lessons","credits":10,"priceCents":60000,"durationMinutes":60,"kinds":["private"],"validDays":180},
 "version":"new-terms","payOptions":[{"method":"venmo","priceCents":60000,"processingFeeCents":0,"totalCents":60000,"cardTiming":null,"timingText":null}],
 "suggestedMethod":"venmo","payHow":null}
""".utf8))
    }

    private static func shown() -> PaySheetQuote {
        PaySheetQuote(title: "Ten lessons with Alex", subtitle: "10 private lessons", amountCents: 50000, payeeFirst: "Alex",
                      payOptions: [], suggestedMethod: "venmo", payHow: nil)
    }

    @Test func buySendsThePriceOnTheSheet() throws {
        let data = try VamoJSON.encoder().encode(PackageBuyInput(packageId: "pkg_1", method: "venmo", seenCents: 50000, version: "old-terms"))
        let raw = try JSONSerialization.jsonObject(with: data)
        let dict = try #require(raw as? [String: Any])
        #expect(dict["seenCents"] as? Int == 50000)
        #expect(dict["version"] as? String == "old-terms")
    }

    @Test func refusalRepricesTheSheetWithTheServerSentence() throws {
        let error = Self.refusal()
        #expect(error.reason == "amount_changed")
        #expect(error.detailNumber("amountCents") == 60000)
        let next = PackPayQuote.repriced(quote: Self.shown(), fresh: try Self.fresh(), message: error.message)
        #expect(next.amountCents == 60000)
        #expect(next.notice == "10 lessons now costs $600, not $500. Nothing was bought.")
        #expect(next.title == "Ten lessons with Alex")
        #expect(next.payOptions.count == 1)
    }

    @Test func theSheetShowsWhatTheQuoteSays() throws {
        let quote = try Self.fresh()
        let sheet = PackPayQuote.map(packName: quote.package.name, coachFirst: "Alex", summary: PackText.publicSummary(quote.package), priceCents: quote.package.priceCents, quote: quote)
        #expect(sheet.title == "Ten lessons with Alex")
        #expect(sheet.subtitle == "10 lessons · Private")
        #expect(sheet.amountCents == 60000)
    }

    @Test func aRefusalShowsTheNewTermsNotTheOldOnes() throws {
        let old = PaySheetQuote(title: "Eight lessons with Alex", subtitle: "8 lessons · Private", amountCents: 60000, payeeFirst: "Alex",
                                payOptions: [], suggestedMethod: "venmo", payHow: nil)
        let next = PackPayQuote.repriced(quote: old, fresh: try Self.fresh(), message: "Ten lessons has changed since you opened it. Nothing was bought.")
        #expect(next.title == "Ten lessons with Alex")
        #expect(next.subtitle == "10 lessons · Private")
        #expect(next.notice == "Ten lessons has changed since you opened it. Nothing was bought.")
    }

    @Test(.enabled(if: PackPriceChangedTests.appSources != nil)) func theSheetReadsTermsFromTheQuoteOnly() {
        let sheet = Self.source("PackPaySheet.swift")
        #expect(sheet.contains("version: offered?.version"))
        #expect(sheet.contains("let pack = offered?.package"))
        #expect(sheet.contains("let pack = fresh.package"))
        #expect(!sheet.contains("case .pack(let pack, let coachFirst, _)"))
    }

    @Test(.enabled(if: PackPriceChangedTests.appSources != nil)) func sheetSendsSeenAndRereadsOnRefusal() {
        let sheet = Self.source("PackPaySheet.swift")
        #expect(sheet.contains("seenCents: quote?.amountCents"))
        #expect(sheet.contains("packPriceChanged(error, pack: pack)"))
        #expect(sheet.contains("PackPayQuote.repriced(quote: quote, fresh: fresh, message: error.message)"))
        #expect(sheet.contains("error.reason == \"amount_changed\""))
    }
}
