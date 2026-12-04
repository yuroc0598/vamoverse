import Foundation
import Testing
@testable import VamoKit

struct StrictInstantTests {
    private func parse(_ text: String) -> StrictInstant? { StrictInstant.parse(text) }

    @Test func validInstantsParseToTheExactUtcInstantAndKeepTheirAttestedOffset() throws {
        let cases: [(String, Double, Int)] = [
            ("2026-12-07T18:00:00Z", 1796666400, 0),
            ("2026-12-07T18:00:00.000Z", 1796666400, 0),
            ("2026-12-07T10:00:00-08:00", 1796666400, -28800),
            ("2026-12-07T10:00:00.000-08:00", 1796666400, -28800),
            ("2026-12-08T03:00:00+09:00", 1796666400, 32400),
            ("2026-12-07T23:30:00+05:30", 1796666400 - 0, 19800),
            ("1970-01-01T00:00:00Z", 0, 0),
            ("2028-02-29T12:00:00Z", 1835438400, 0),
            ("2026-12-07T18:00:00.5Z", 1796666400.5, 0),
            ("2026-12-07T18:00:00.123456789Z", 1796666400.123456789, 0),
        ]
        for (text, expected, offset) in cases {
            let parsed = try #require(parse(text), "\(text)")
            #expect(abs(parsed.date.timeIntervalSince1970 - expected) < 0.000_001 && parsed.offsetSeconds == offset, "\(text)")
        }
    }

    @Test func parsingAgreesWithFoundationOnEveryValidSpellingSoNothingIsMisread() throws {
        let style = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        let samples = ["2026-03-08T09:59:59.999Z", "2026-03-08T10:00:00.000Z", "2026-11-01T08:30:00.000Z", "2026-11-01T09:30:00.000Z", "2026-12-31T23:59:59.000Z", "2024-02-29T00:00:00.000Z", "2000-02-29T00:00:00.000Z"]
        for text in samples {
            let ours = try #require(parse(text), "\(text)")
            let foundation = try style.parse(text)
            #expect(abs(ours.date.timeIntervalSince(foundation)) < 0.001, "\(text)")
        }
        let offset = try #require(parse("2026-11-01T01:30:00-08:00"))
        let other = try #require(parse("2026-11-01T01:30:00-07:00"))
        #expect(other.date.timeIntervalSince(offset.date) == -3600)
    }

    @Test func offsetlessImpossibleAndMalformedInstantsAreRejectedWithNoRollover() {
        let rejected = [
            "2026-12-07T10:00:00", "2026-12-07T10:00:00.000", "2026-12-07", "2026-12-07 10:00:00Z", "2026-12-07t10:00:00Z", "2026-12-07T10:00:00z",
            "2026-12-07T25:00:00Z", "2026-12-07T24:00:00Z", "2026-12-07T10:60:00Z", "2026-12-07T10:00:60Z", "2026-02-30T10:00:00Z", "2026-02-29T10:00:00Z",
            "2026-13-01T10:00:00Z", "2026-00-10T10:00:00Z", "2026-12-00T10:00:00Z", "2026-12-32T10:00:00Z", "2100-02-29T00:00:00Z", "2026-04-31T00:00:00Z",
            "2026-12-07T10:00:00+0800", "2026-12-07T10:00:00+08", "2026-12-07T10:00:00+24:00", "2026-12-07T10:00:00+08:60", "2026-12-07T10:00:00 -08:00",
            "2026-12-07T10:00:00.Z", "2026-12-07T10:00:00.1234567890Z", "2026-12-07T10:00:00ZZ", "2026-12-07T10:00:00Z ", " 2026-12-07T10:00:00Z", "", "yesterday",
            "26-12-07T10:00:00Z", "2026-1-07T10:00:00Z", "2026-12-07T1:00:00Z", "2026-12-07T10:00:00-0800", "2026-12-07T10:00:00Z+08:00", "０２６-12-07T10:00:00Z", "2026-12-07T10:00:00.5.5Z",
        ]
        for text in rejected { #expect(parse(text) == nil, "\(text)") }
    }

    @Test func theAttestedOffsetCrossChecksAgainstTheProviderZoneAndTellsTheTwoFallBackOccurrencesApart() throws {
        let zone = "America/Los_Angeles"
        let summer = try #require(parse("2026-11-01T01:30:00-07:00"))
        let winter = try #require(parse("2026-11-01T01:30:00-08:00"))
        #expect(summer.matches(zoneId: zone) && winter.matches(zoneId: zone) && summer.date != winter.date)
        let wrongForSummer = try #require(parse("2026-11-01T01:30:00-08:00"))
        let atSummerInstant = try #require(parse("2026-11-01T08:30:00Z"))
        #expect(!atSummerInstant.matches(zoneId: zone) && wrongForSummer.matches(zoneId: zone))
        let ordinary = try #require(parse("2026-12-07T10:00:00-08:00"))
        let wrongOffset = try #require(parse("2026-12-07T10:00:00-07:00"))
        #expect(ordinary.matches(zoneId: zone) && !wrongOffset.matches(zoneId: zone))
        #expect(!ordinary.matches(zoneId: "Asia/Tokyo") && !ordinary.matches(zoneId: "Not/AZone"))
        let utc = try #require(parse("2026-12-07T18:00:00Z"))
        #expect(!utc.matches(zoneId: zone))
        let tokyo = try #require(parse("2026-12-08T03:00:00+09:00"))
        #expect(tokyo.matches(zoneId: "Asia/Tokyo") && !tokyo.matches(zoneId: zone))
        let springForward = try #require(parse("2026-03-08T03:30:00-07:00"))
        let beforeJump = try #require(parse("2026-03-08T01:30:00-08:00"))
        #expect(springForward.matches(zoneId: zone) && beforeJump.matches(zoneId: zone))
        let phantom = try #require(parse("2026-03-08T02:30:00-08:00"))
        #expect(phantom.date == VamoJSON.parseDate("2026-03-08T10:30:00.000Z") && phantom.date.timeIntervalSince(beforeJump.date) == 3600)
        #expect(phantom.matches(zoneId: zone) == false)
        let skippedWithSummerOffset = try #require(parse("2026-03-08T02:30:00-07:00"))
        #expect(skippedWithSummerOffset.date == VamoJSON.parseDate("2026-03-08T09:30:00.000Z") && !skippedWithSummerOffset.matches(zoneId: zone))
    }

    @Test func theCalendarLayoutAccessorIsInternalSoTheAppPathMustCheckBoundsAndCoverage() throws {
        let source = try readKit("CalendarDayRead.swift")
        #expect(source.contains("    func layout() -> DayGridLayout? {") && !source.contains("public func layout()"))
        #expect(source.contains("public func render(advertised: DayBounds?) -> DayGridRender") && source.contains("public func mayShowAvailable(advertised: DayBounds?) -> Bool"))
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["VK_APP_SOURCES"] != nil))
    func noAppSourceCallsTheUncheckedSessionLayoutAccessor() throws {
        let root = try #require(ProcessInfo.processInfo.environment["VK_APP_SOURCES"])
        let names = try FileManager.default.contentsOfDirectory(atPath: root).filter { $0.hasSuffix(".swift") }
        #expect(!names.isEmpty)
        for name in names {
            let source = try String(contentsOfFile: root + "/" + name, encoding: .utf8)
            #expect(!source.contains(".layout()"), "\(name)")
        }
    }

    private func readKit(_ name: String) throws -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<2 { directory.deleteLastPathComponent() }
        let candidates = [directory.appendingPathComponent("Sources/VamoKit/\(name)"), URL(fileURLWithPath: ProcessInfo.processInfo.environment["VK_KIT_SOURCES"] ?? "/nonexistent").appendingPathComponent(name)]
        for url in candidates { if let text = try? String(contentsOf: url, encoding: .utf8) { return text } }
        throw KitSourceMissing()
    }

    private struct KitSourceMissing: Error {}
}
