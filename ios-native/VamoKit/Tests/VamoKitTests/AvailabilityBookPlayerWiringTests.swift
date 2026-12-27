import Foundation
import Testing
@testable import VamoKit

struct AvailabilityBookPlayerWiringTests {
    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("AvailabilityBookScreen.swift").path) ? candidate : nil
    }()

    private static func source() -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent("AvailabilityBookScreen.swift"), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func thePlayerPriceAsksThePickedDayForThePickedPlayer() {
        let view = Self.source()
        let price = Self.section(of: view, from: "private func price(for player:", to: "private func clearPriced()")
        #expect(!price.isEmpty)
        #expect(price.contains("forPlayerId: player"))
        #expect(price.contains("days: selected.isEmpty ? AvailabilityBook.stripDays : 1"))
        #expect(price.contains("AvailabilityBook.sameSlot(as: slot, in: answer)"))
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func anOlderAnswerNeverOverwritesANewerPick() {
        let view = Self.source()
        let price = Self.section(of: view, from: "private func price(for player:", to: "private func clearPriced()")
        #expect(price.components(separatedBy: "guard round == priceRound else { return }").count - 1 == 2)
        #expect(view.components(separatedBy: "priceRound += 1").count - 1 == 2)
        #expect(view.components(separatedBy: "clearPriced()").count - 1 == 3)
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func onlyAJuniorIsPricedAndTheRestStaysAsToday() {
        let view = Self.source()
        #expect(view.contains("picked.isJunior, picked.id != session.account?.playerId"))
        #expect(view.contains("role != \"hitting\""))
        #expect(view.contains("if playerId == pickedJunior?.id {"))
        #expect(view.contains("Task { await price(for: player.id, like: slot) }"))
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func priceQuoteAndBookingReadThePricedTimeAndWaitForIt() {
        let view = Self.source()
        #expect(view.contains("let priced = pickedJunior == nil ? slot : (pricedSlot ?? slot)"))
        #expect(view.contains("book(priced)"))
        #expect(view.contains(".task(id: priced.slotToken)"))
        #expect(view.contains("await loadQuote(priced)"))
        #expect(view.components(separatedBy: "Text(priced.priceText)").count - 1 == 2)
        #expect(view.contains("pricedLoading || (pickedJunior != nil && pricedSlot == nil)"))
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func failureKeepsThePickWithTryAgainAndAGoneTimeReadsTaken() {
        let view = Self.source()
        let price = Self.section(of: view, from: "private func price(for player:", to: "private func clearPriced()")
        #expect(!price.contains("playerId ="))
        #expect(view.contains("accessibilityIdentifier(\"book.price.retry\")"))
        #expect(price.contains("notice = \"That time was just taken. Pick another time.\""))
        #expect(price.contains("confirming = nil"))
    }

    @Test(.enabled(if: AvailabilityBookPlayerWiringTests.appSources != nil)) func rowsSheetOpenAndNextRepriceAndANewTimeOrHimselfClears() {
        let view = Self.source()
        #expect(view.contains(".onAppear"))
        #expect(view.contains("if let junior = pickedJunior, pricedSlot == nil {"))
        #expect(view.components(separatedBy: "Task { await price(for: junior.id, like: slot) }").count - 1 == 3)
        #expect(view.contains("private func choose(_ slot: OpenAvailability.Slot) {\n        clearPriced()"))
    }
}
