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
        #expect(Call<NoInput, ProviderFeedStatus>.getCalendarFeeds.operation.name == "getCalendarFeeds")
        #expect(Call<ProviderFeedInput, ProviderFeedLink>.connectCalendarFeed.operation.name == "connectCalendarFeed")
        #expect(Call<ProviderFeedInput, DisconnectedFeed>.disconnectCalendarFeed.operation.name == "disconnectCalendarFeed")
        let keys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(ProviderFeedInput(provider: .google))) as? [String: Any] ?? [:]).keys)
        #expect(keys == ["provider"])
        #expect(Call<NoInput, SyncConnectionList>.getSyncConnections.operation.path == "/v1/calendar/connections")
        #expect(Call<SyncAuthorizeInput, SyncAuthorization>.authorizeSyncConnection.operation.path == "/v1/calendar/connections/{provider}/authorization")
        #expect(Call<SyncGrantInput, SyncConnection>.claimSyncGrant.operation.path == "/v1/calendar/connections/{provider}/grant")
        #expect(Call<SyncPathInput, SyncCalendarList>.listSyncCalendars.operation.path == "/v1/calendar/connections/{provider}/calendars")
        #expect(Call<SyncChooseInput, SyncConnection>.chooseSyncCalendar.operation.path == "/v1/calendar/connections/{provider}")
        #expect(Call<SyncPathInput, SyncConnection>.removeSyncConnection.operation.path == "/v1/calendar/connections/{provider}")
        let authKeys = Set((try JSONSerialization.jsonObject(with: JSONEncoder().encode(SyncAuthorizeInput(.google))) as? [String: Any] ?? [:]).keys)
        #expect(authKeys == ["provider", "client"])
    }

    @Test func theLockedCopyIsExact() {
        #expect(CalendarSyncCopy.notConnected == "Not connected")
        #expect(CalendarSyncCopy.connectedLabel("Tennis") == "Connected · Tennis")
        #expect(CalendarSyncCopy.connect == "Connect" && CalendarSyncCopy.switch == "Switch" && CalendarSyncCopy.disconnect == "Disconnect")
        #expect(CalendarSyncCopy.chooseCalendar == "Choose a calendar")
        #expect(CalendarSyncCopy.disconnectTitle == "Disconnect calendar?" && CalendarSyncCopy.disconnectMessage == "Your bookings stay in Vamoverse." && CalendarSyncCopy.back == "Back")
        #expect(CalendarSyncCopy.connectedToast == "Calendar connected." && CalendarSyncCopy.disconnectedToast == "Calendar disconnected.")
        #expect(CalendarSyncCopy.outlookInstruction == "Copy the link. In Outlook on the web, go to Calendar → Add calendar → Subscribe from web, then paste it.")
        #expect(CalendarSyncCopy.denied == "Nothing was connected.")
        #expect(CalendarSyncCopy.expired == "That took too long. Nothing was connected.")
        #expect(CalendarSyncCopy.scope == "Both permissions are needed to add your lessons. Nothing was connected.")
        #expect(CalendarSyncCopy.failed == "That didn’t work. Nothing was connected.")
        #expect(CalendarSyncCopy.loadFailed == "Your calendars can’t be loaded right now.")
        #expect(CalendarSyncCopy.noCalendars == "No calendars available.")
        #expect(CalendarSyncCopy.tryAgain == "Try again")
        #expect(CalendarSyncCopy.signInAgain("Tennis") == "Sign in again · Tennis")
        #expect(CalendarSyncCopy.goneNote("Google Calendar", "Tennis") == "The calendar Tennis isn’t in Google Calendar any more. Choose another one.")
        #expect(CalendarSyncCopy.notSetupNote("Outlook") == "Outlook isn’t set up yet. Nothing is connected.")
        #expect(CalendarSyncCopy.privateTitle == "Private calendar link")
        #expect(CalendarSyncCopy.resetTitle == "Make a new link?" && CalendarSyncCopy.resetMessage == "The old one stops working in every calendar that uses it.")
        #expect(CalendarSyncCopy.newLinkReady == "New link ready. The old one no longer works.")
    }

    @Test func theConnectionStatesDecodeFromTheServerWords() throws {
        let list = try VamoJSON.decoder().decode(SyncConnectionList.self, from: Data(#"{"providers":[{"provider":"google","available":true,"state":"connected","calendarName":"Tennis","lastSyncedAt":null,"note":null},{"provider":"outlook","available":false,"state":"not_connected","calendarName":null,"lastSyncedAt":null,"note":null}]}"#.utf8))
        #expect(list.providers.count == 2)
        #expect(list.providers[0].state == .connected && list.providers[0].calendarName == "Tennis")
        #expect(list.providers[1].available == false && list.providers[1].state == .notConnected)
    }

    @Test func theCalendarChoicesDecodeFromTheServerWords() throws {
        let list = try VamoJSON.decoder().decode(SyncCalendarList.self, from: Data(#"{"calendars":[{"ref":"tennis","name":"Tennis","primary":false}]}"#.utf8))
        #expect(list.calendars.map(\.id) == ["tennis"])
        #expect(list.calendars.map(\.name) == ["Tennis"])
    }

    @Test func theAuthorizationCarriesTheConsentAddress() throws {
        let auth = try VamoJSON.decoder().decode(SyncAuthorization.self, from: Data(#"{"authorizeUrl":"https://example.invalid/auth","expiresAt":"2026-12-24T00:00:00Z"}"#.utf8))
        #expect(auth.authorizeUrl.scheme == "https")
    }

    @Test func theAuthReturnTellsAGrantFromAProblem() {
        #expect(parseSyncAuthReturn(URL(string: "vamoverse://settings/calendar/google?grant=abc")!) == SyncAuthReturn(grant: "abc", problem: nil))
        #expect(parseSyncAuthReturn(URL(string: "vamoverse://settings/calendar/google?problem=denied")!) == SyncAuthReturn(grant: nil, problem: "denied"))
        #expect(CalendarSyncCopy.problemSentence("denied") == CalendarSyncCopy.denied)
        #expect(CalendarSyncCopy.problemSentence("expired") == CalendarSyncCopy.expired)
        #expect(CalendarSyncCopy.problemSentence("scope") == CalendarSyncCopy.scope)
        #expect(CalendarSyncCopy.problemSentence("nope") == CalendarSyncCopy.failed)
    }

    private static let directory: URL = {
        var url = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String { (try? String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)) ?? "" }

    @Test(.enabled(if: !CalendarProviderSyncTests.source("CalendarScreen.swift").isEmpty)) func theHubSignsInAndOpensTheServerChoice() {
        let screen = Self.source("CalendarScreen.swift")
        for token in ["CalendarSyncProvider.allCases",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).connect\")",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).switch\")",
                      ".accessibilityIdentifier(\"calendar.\\(provider.rawValue).disconnect\")",
                      "session.api.run(.getSyncConnections",
                      "session.api.run(.authorizeSyncConnection, SyncAuthorizeInput(provider))",
                      "session.api.run(.removeSyncConnection, SyncPathInput(provider))",
                      "session.api.run(.createCalendarFeed",
                      "session.api.run(.resetCalendarFeed",
                      "EPConfirmCard(title: CalendarSyncCopy.disconnectTitle",
                      "EPConfirmCard(title: CalendarSyncCopy.resetTitle",
                      "\"calendar.link.copy\"", "\"calendar.link.reset\"",
                      "webAuthenticationSession.authenticate(using: auth.authorizeUrl",
                      "parseSyncAuthReturn(returned)",
                      "SyncChoiceScreen(provider:",
                      "CalendarChooseScreen(provider: provider",
                      ".accessibilityIdentifier(\"calendar.choose.tryAgain\")",
                      "CalendarSyncCopy.disconnectTitle", "CalendarSyncCopy.disconnectedToast", "CalendarSyncCopy.connectedToast",
                      "EPRowLabel(title: option.name, symbol: \"calendar\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(!screen.contains("sheet = link") && !screen.contains("CalendarSubscribeSheet"), "Google and Outlook sign in now, they no longer open the link sheet")
        #expect(!screen.contains("connectCalendarFeed") && !screen.contains("getCalendarFeeds"), "the rows read the connections, not the feeds")
        #expect(!screen.contains("requestAccess") || screen.contains("EventKit") || Self.source("AppleCalendarStore.swift").contains("requestFullAccessToEvents"),
                "device access lives in the store, behind canImport")
    }

    @Test(.enabled(if: !CalendarProviderSyncTests.source("CalendarScreen.swift").isEmpty)) func theSyncRowsMatchTheLook() {
        let screen = Self.source("CalendarScreen.swift")
        for token in ["EPPageHeader(title: \"Calendar sync\"", ".navigationBarBackButtonHidden(true)", ".toolbar(.hidden, for: .navigationBar)",
                      "EPGroupedCard {", "EPCardDivider()", ".frame(minWidth: 73, minHeight: 43)", ".frame(minHeight: 61)",
                      "Text(provider.title).font(.system(size: 17, weight: .semibold))",
                      ".font(.subheadline)",
                      ".accessibilityIdentifier(\"calendar.choose.subtitle\")"] {
            #expect(screen.contains(token), "\(token)")
        }
        #expect(screen.components(separatedBy: "Text(provider.title)").count - 1 == 1, "title row only, the choosers carry the provider in the header")
    }
}
