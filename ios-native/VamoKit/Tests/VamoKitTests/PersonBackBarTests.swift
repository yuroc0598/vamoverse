import Foundation
import Testing
@testable import VamoKit

struct PersonBackBarTests {
    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    private static func count(_ text: String, _ token: String) -> Int { text.components(separatedBy: token).count - 1 }

    private static func check(_ file: String, backId: String) {
        let screen = source(file)
        #expect(!screen.isEmpty)
        #expect(screen.contains("PersonBar(dismiss:"), "\(file): the bar is the shared one")
        #expect(screen.contains(".safeAreaInset(edge: .top, spacing: 0)"))
        #expect(screen.contains(".epSwipeBack()"))
        #expect(screen.contains("\"\(backId)\""))
    }

    @Test(.enabled(if: !PersonBackBarTests.source("PlayerProfileScreen.swift").isEmpty)) func thePersonBarUsesTheScreensDismiss() {
        let screen = Self.source("PlayerProfileScreen.swift")
        #expect(screen.contains("PersonBar(dismiss: outerDismiss"))
        #expect(screen.contains("outerDismiss: dismiss"))
        #expect(!screen.contains("PersonBackButton(dismiss:"))
    }

    @Test(.enabled(if: !PersonBackBarTests.source("ProviderScreen.swift").isEmpty)) func theCoachBarUsesTheScreensDismiss() {
        let screen = Self.source("ProviderScreen.swift")
        #expect(screen.contains("PersonBar(dismiss: outerDismiss"))
        #expect(screen.contains("outerDismiss: dismiss"))
        #expect(!screen.contains("PersonBackButton(dismiss:"))
    }

    @Test(.enabled(if: !PersonBackBarTests.source("StudentScreen.swift").isEmpty)) func theStudentBarUsesTheScreensOwnDismiss() {
        let screen = Self.source("StudentScreen.swift")
        #expect(screen.contains("PersonBar(dismiss: dismiss"))
    }

    @Test(.enabled(if: !PersonBackBarTests.source("PersonPage.swift").isEmpty)) func theSharedBarHasASolidBackingAndATappableBack() {
        let page = Self.source("PersonPage.swift")
        #expect(page.contains(".background(MeProfileLook.topGreen.ignoresSafeArea(edges: .top))"))
        #expect(page.contains(".frame(width: 44, height: 44)"))
        #expect(page.contains(".contentShape(Rectangle())"))
    }

    @Test(.enabled(if: !PersonBackBarTests.source("StudentScreen.swift").isEmpty)) func theBarMeetsTheHeadWithoutASystemGap() {
        for file in ["StudentScreen.swift", "PlayerProfileScreen.swift", "ProviderScreen.swift"] {
            #expect(Self.source(file).contains(".safeAreaInset(edge: .top, spacing: 0)"))
        }
    }

    @Test(.enabled(if: !PersonBackBarTests.source("StudentScreen.swift").isEmpty)) func theStudentPageKeepsItsBackBarAboveTheScroll() { Self.check("StudentScreen.swift", backId: "student.back") }
    @Test(.enabled(if: !PersonBackBarTests.source("PlayerProfileScreen.swift").isEmpty)) func thePersonPageKeepsItsBackBarAboveTheScroll() { Self.check("PlayerProfileScreen.swift", backId: "player.back") }
    @Test(.enabled(if: !PersonBackBarTests.source("ProviderScreen.swift").isEmpty)) func theCoachPageKeepsItsBackBarAboveTheScroll() { Self.check("ProviderScreen.swift", backId: "provider.back") }
}
