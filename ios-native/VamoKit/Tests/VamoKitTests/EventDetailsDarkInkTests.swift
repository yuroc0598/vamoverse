import Foundation
import Testing
@testable import VamoKit

struct EventDetailsDarkInkTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    @Test(.enabled(if: !EventDetailsDarkInkTests.source("EventDetailsScreen.swift").isEmpty)) func everyFixedLightBoxHasFixedInkWords() {
        let text = Self.source("EventDetailsScreen.swift")
        let boxes: [(String, Int)] = [
            (".background(on ? Color(hex: 0x0B6E73) : cancelled ? EP.line : Color(hex: 0xEDF5F4)", 600),
            (".background(EP.tintMint, in: RoundedRectangle(cornerRadius: 8, style: .continuous))", 1500),
            (".background(EP.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))", 1500),
        ]
        for (box, window) in boxes {
            guard let range = text.range(of: box) else {
                Issue.record("\(box) gone")
                continue
            }
            let before = String(text[..<range.lowerBound].suffix(window))
            #expect(before.contains("EP.text(.primary, on: .white)") || before.contains("EP.text(.secondary, on: .white)"), "\(box)")
            #expect(!before.contains("SagePaint.secondaryText"), "\(box) still feeds the adaptive role")
            #expect(!before.contains("Color(hex: 0x285556)") || box.contains("EP.line"), "only the day chip keeps a numbered ink")
        }
    }

    @Test(.enabled(if: !EventDetailsDarkInkTests.source("EventDetailsScreen.swift").isEmpty)) func thePinnedLinesUseRoles() {
        let text = Self.source("EventDetailsScreen.swift")
        #expect(text.contains("Text(value).font(.subheadline.weight(.bold)).foregroundStyle(EP.text(.primary, on: .white))"))
        #expect(text.contains("Text(\"unpaid\").font(.caption).foregroundStyle(EP.text(.secondary, on: .white))"))
        #expect(text.contains("Text(\"Received\").font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white))"))
        #expect(text.contains("Text(data.view.kind == \"private\" ? \"Price\" : \"Per player\").font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white))"))
        #expect(text.contains("cancelled ? EP.text(.secondary, on: .white) : Color(hex: 0x285556)"))
    }

    @Test(.enabled(if: !EventDetailsDarkInkTests.source("Components.swift").isEmpty)) func thePlaceAddressKeepsFixedInkOnTheCard() {
        #expect(Self.source("Components.swift").contains("var fixedInk = false"))
        #expect(Self.source("Components.swift").contains("foregroundStyle(fixedInk ? EP.text(.secondary, on: .white) : SagePaint.secondaryText)"))
        #expect(Self.source("EventSummaryViews.swift").contains("PlaceLink(name: placeName, address: placeAddress, fixedInk: true)"))
    }
}
