import Foundation
import Testing
@testable import VamoKit

struct CalendarProviderSyncTests {
    @Test func theThreeProvidersCarryTheFrozenTitles() {
        #expect(CalendarSyncProvider.allCases.map(\.title) == ["Apple Calendar", "Google Calendar", "Outlook"])
        #expect(CalendarSyncProvider.allCases.map(\.rawValue) == ["apple", "google", "outlook"])
    }

    @Test func theFeedStatesDecodeFromTheServerWords() throws {
        let status = try VamoJSON.decoder().decode(ProviderFeedStatus.self, from: Data(#"{"feeds":[{"provider":"google","state":"link_ready"},{"provider":"outlook","state":"subscribed"}]}"#.utf8))
        #expect(status.state(of: .google) == .linkReady)
        #expect(status.state(of: .outlook) == .subscribed)
        #expect(status.state(of: .apple) == .disconnected, "Apple has no server feed; absence is disconnected")
        let empty = try VamoJSON.decoder().decode(ProviderFeedStatus.self, from: Data(#"{"feeds":[]}"#.utf8))
        #expect(empty.state(of: .google) == .disconnected)
    }

    @Test func theLinkCarriesThePrivateHttpsUrl() throws {
        let link = try VamoJSON.decoder().decode(ProviderFeedLink.self, from: Data(#"{"provider":"google","state":"link_ready","httpsUrl":"https://example.invalid/api/calendar/abc.ics"}"#.utf8))
        #expect(link.httpsUrl.scheme == "https")
        #expect(link.id == "google")
    }

    @Test func theCommandsUseTheServerContractNames() throws {
        #expect(Command<NoInput, ProviderFeedStatus>.calendarProviderFeedStatus.name == "calendar.providerFeedStatus")
        #expect(Command<ProviderFeedInput, ProviderFeedLink>.calendarConnectProviderFeed.name == "calendar.connectProviderFeed")
        #expect(Command<ProviderFeedInput, ProviderFeedLink>.calendarDisconnectProviderFeed.name == "calendar.disconnectProviderFeed")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(ProviderFeedInput(provider: .google))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["provider"])
    }

    @Test func theLockedCopyIsExact() {
        #expect(CalendarSyncCopy.notConnected == "Not connected")
        #expect(CalendarSyncCopy.connectedLabel("Tennis") == "Connected · Tennis")
        #expect(CalendarSyncCopy.connect == "Connect" && CalendarSyncCopy.switch == "Switch" && CalendarSyncCopy.disconnect == "Disconnect")
        #expect(CalendarSyncCopy.chooseCalendar == "Choose calendar")
        #expect(CalendarSyncCopy.disconnectTitle == "Disconnect calendar?" && CalendarSyncCopy.disconnectMessage == "Your bookings stay in Vamoverse." && CalendarSyncCopy.back == "Back")
        #expect(CalendarSyncCopy.connectedToast == "Calendar connected." && CalendarSyncCopy.disconnectedToast == "Calendar disconnected.")
        #expect(CalendarSyncCopy.outlookInstruction == "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it.")
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !CalendarProviderSyncTests.source("CalendarScreen.swift").isEmpty)) func theHubChoosesSubscribeSheetAndConfirmMatchFrames77To81() {
        let screen = Self.source("CalendarScreen.swift")
        for token in ["CalendarSyncProvider.allCases", "apple.binding.map { CalendarSyncCopy.connectedLabel($0.title) } ?? CalendarSyncCopy.notConnected",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).connect\")",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).switch\")",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).disconnect\")",
                      "session.api.run(.calendarProviderFeedStatus)",
                      "session.api.run(.calendarConnectProviderFeed, ProviderFeedInput(provider: provider))",
                      "session.api.run(.calendarDisconnectProviderFeed, ProviderFeedInput(provider: provider))",
                      "CalendarChooseScreen(provider: provider", "CalendarSubscribeSheet(provider:",
                      "UIPasteboard.general.string = link.httpsUrl.absoluteString",
                      "CalendarSyncCopy.disconnectTitle", "CalendarSyncCopy.disconnectedToast", "CalendarSyncCopy.connectedToast",
                      "EPRowLabel(title: calendar.title, symbol: \"calendar\") { EPChevron() }"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("calendarResetFeed") && !screen.contains("CalendarSyncLinks"), "the feed-link screen is replaced, not extended")
        #expect(screen.components(separatedBy: "choosing = provider").count - 1 == 1, "only Apple opens the device chooser")
        #expect(screen.contains("sheet = link"), "Google and Outlook open the subscription sheet straight from Connect")
        #expect(!screen.contains("requestAccess") || screen.contains("EventKit") || Self.source("AppleCalendarStore.swift").contains("requestFullAccessToEvents"),
                "device access lives in the store, behind canImport")
    }

    @Test(.enabled(if: !CalendarProviderSyncTests.source("CalendarScreen.swift").isEmpty)) func theSyncRowsMatchFrames77To81() {
        let screen = Self.source("CalendarScreen.swift")
        for token in ["EPPageHeader(title: \"Calendar sync\"", ".navigationBarBackButtonHidden(true)", ".toolbar(.hidden, for: .navigationBar)",
                      "EPGroupedCard {", "EPCardDivider()", ".frame(width: 73, height: 43)", ".frame(minHeight: 61)",
                      "if provider != .apple {",
                      "Text(provider.title).font(.subheadline.weight(.bold))",
                      "Text(provider.title)",
                      ".font(.subheadline)",
                      ".accessibilityIdentifier(\"calendar.choose.subtitle\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(screen.components(separatedBy: "Text(provider.title)").count - 1 == 2, "title row plus chooser subtitle, no section label")
    }
}
