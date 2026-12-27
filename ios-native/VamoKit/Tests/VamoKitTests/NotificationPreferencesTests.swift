import Foundation
import Testing
@testable import VamoKit

struct NotificationPreferencesTests {
    @Test func theCommandsAndTheServerShapeAreTheBackendOnes() throws {
        #expect(Call<NoInput, NotificationPreferences>.getNotificationPreferences.operation.name == "getNotificationPreferences")
        #expect(Call<NotificationPreferencesPatch, NotificationPreferences>.updateNotificationPreferences.operation.name == "updateNotificationPreferences")
        let json = #"{"messages":false,"groupUpdates":true,"bookings":true,"payments":true,"invites":true,"reminder24h":true,"reminder2h":false,"quietHours":true,"quietFrom":"21:30","quietTo":"06:15"}"#
        let decoded = try JSONDecoder().decode(NotificationPreferences.self, from: Data(json.utf8))
        #expect(decoded == NotificationPreferences(messages: false, groupUpdates: true, bookings: true, payments: true, invites: true, reminder24h: true, reminder2h: false, quietHours: true, quietFrom: "21:30", quietTo: "06:15"))
        #expect(NotificationPreferences.defaults.messages && !NotificationPreferences.defaults.quietHours)
        #expect(NotificationPreferences.defaults.quietFrom == "22:00" && NotificationPreferences.defaults.quietTo == "07:00")
    }

    @Test func aPatchSendsOnlyTheFieldsItChanges() throws {
        let one = try JSONEncoder().encode(NotificationPreferencesPatch(messages: false))
        #expect(String(decoding: one, as: UTF8.self) == #"{"messages":false}"#)
        let times = try JSONEncoder().encode(NotificationPreferencesPatch(quietHours: true, quietFrom: "21:00"))
        let object = try #require(try JSONSerialization.jsonObject(with: times) as? [String: Any])
        #expect(Set(object.keys) == ["quietHours", "quietFrom"])
        let none = try JSONEncoder().encode(NotificationPreferencesPatch())
        #expect(String(decoding: none, as: UTF8.self) == "{}")
    }

    @Test func applyingAPatchChangesOnlyThoseFields() {
        let next = NotificationPreferences.defaults.applying(NotificationPreferencesPatch(payments: false, reminder2h: false, quietHours: true, quietTo: "06:30"))
        var expected = NotificationPreferences.defaults
        expected.payments = false; expected.reminder2h = false; expected.quietHours = true; expected.quietTo = "06:30"
        #expect(next == expected)
        #expect(NotificationPreferences.defaults.applying(NotificationPreferencesPatch()) == NotificationPreferences.defaults)
    }

    @Test func eachActivityRowTogglesItsOwnCategoryAndNothingElse() {
        #expect(NotificationActivity.allCases.map(\.title) == ["Messages", "Group updates", "Bookings & changes", "Payments", "Invites & requests"])
        for row in NotificationActivity.allCases {
            let off = NotificationPreferences.defaults.applying(row.patch(false))
            #expect(!row.isOn(in: off), "\(row.title)")
            #expect(NotificationActivity.allCases.filter { $0 != row }.allSatisfy { $0.isOn(in: off) }, "\(row.title) changes only itself")
            #expect(off.applying(row.patch(true)) == NotificationPreferences.defaults, "\(row.title) turns back on")
            #expect(!row.isOn(in: NotificationPreferences.defaults.applying(row.patch(false))))
        }
    }

    @Test func timesAreShownTwelveHourAndValidatedAsTwentyFourHour() {
        #expect(NotificationPreferences.displayTime("22:00") == "10:00 PM")
        #expect(NotificationPreferences.displayTime("07:00") == "7:00 AM")
        #expect(NotificationPreferences.displayTime("00:05") == "12:05 AM")
        #expect(NotificationPreferences.displayTime("12:30") == "12:30 PM")
        #expect(NotificationPreferences.displayTime("nope") == "nope")
        #expect(NotificationPreferences.minutes("07:30") == 450)
        for bad in ["7:30", "24:00", "07:60", "0730", "07:30:00", "", "aa:bb"] { #expect(NotificationPreferences.minutes(bad) == nil, "\(bad)") }
        #expect(NotificationPreferences.clock(minutes: 450) == "07:30")
        #expect(NotificationPreferences.clock(minutes: -60) == "23:00")
        #expect(NotificationPreferences.clock(minutes: 1440 + 5) == "00:05")
    }

    @Test func theQuietHoursRowSaysOffOrTheWindow() {
        #expect(NotificationPreferences.defaults.quietSummary == "Off")
        var on = NotificationPreferences.defaults
        on.quietHours = true
        #expect(on.quietSummary == "10:00 PM – 7:00 AM")
    }

    @Test func theRemindersRowNamesEachArmedReminderOrOff() {
        #expect(NotificationPreferences.defaults.remindersSummary == "24 hours and 2 hours before")
        var one = NotificationPreferences.defaults
        one.reminder2h = false
        #expect(one.remindersSummary == "24 hours before")
        var none = NotificationPreferences.defaults
        none.reminder24h = false
        none.reminder2h = false
        #expect(none.remindersSummary == "Off")
    }

    private static let appSources: URL? = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let candidate = directory.appendingPathComponent("Vamoverse", isDirectory: true)
        return FileManager.default.fileExists(atPath: candidate.appendingPathComponent("MeScreen.swift").path) ? candidate : nil
    }()

    private static func source(_ name: String) -> String {
        guard let root = appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    @Test func theAppSourceAnchorIsPresentWhenTheVerificationRunRequiresIt() {
        let required = ProcessInfo.processInfo.environment["VAMO_REQUIRE_APP_SOURCES"] == "1"
        #expect(Self.appSources != nil || !required)
    }

    @Test(.enabled(if: NotificationPreferencesTests.appSources != nil)) func theNotificationScreensDrawTheApprovedRowsAndSaveOnlyThroughThePreferenceCommands() {
        let screens = Self.source("NotificationPreferenceScreens.swift")
        #expect(screens.contains("session.api.run(.getNotificationPreferences, NoInput())"))
        #expect(screens.contains("session.api.run(.updateNotificationPreferences, patch)"))
        #expect(screens.components(separatedBy: ".updateNotificationPreferences").count - 1 == 1)
        #expect(screens.contains("preferences = before.applying(patch)"), "optimistic")
        #expect(screens.contains("if pending == 0 { preferences = saved }"), "only the last write adopts the server answer")
        #expect(screens.contains("guard signIn == session.signInGeneration, seen == version else { return }"), "a load older than the latest tap never clobbers it")
        #expect(screens.contains("if pending == 0 { await load(session) }"), "a failure re-reads the truth")
        #expect(screens.contains("WhiteCard(rows: NotificationActivity.allCases.map { row in"))
        #expect(screens.contains("EPRowLabel(title: NotificationPreferenceCopy.quietTitle, subtitle: preferences.quietSummary, minHeight: 56) { SvgChevron() }"))
        #expect(screens.contains("EPRowLabel(title: NotificationPreferenceCopy.remindersTitle, subtitle: preferences.remindersSummary, minHeight: 56) { SvgChevron() }"))
        #expect(screens.contains("AccountSectionTitle(text: NotificationPreferenceCopy.timingHeading)"), "Timing stands apart from Activity")
        #expect(screens.contains("AccountPageHeader(title: NotificationPreferenceCopy.remindersTitle, back: { dismiss() }, backId: \"notifications.reminders.back\")") && screens.contains("AccountPageHeader(title: NotificationPreferenceCopy.quietTitle, back: { dismiss() }, backId: \"notifications.quiet.back\")"))
        #expect(screens.contains("NotificationPreferencesPatch(reminder24h: $0)") && screens.contains("NotificationPreferencesPatch(reminder2h: $0)"))
        #expect(screens.contains("FormDateTimeRow(label: title, selection:") && screens.contains("components: [.hourAndMinute], identifier: identifier, compact: true)"))
        #expect(screens.contains("if preferences.quietHours {"), "From and To only while quiet hours are on")
        #expect(screens.components(separatedBy: ".tint(EP.green)").count - 1 == 1, "one toggle row, Deep Sage")
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("EPPageHeader(title: \"Notifications\", back: { dismiss() })"))
        #expect(settings.contains("NotificationPreferenceSections(store: preferences)"))
        #expect(settings.contains("@State private var preferences = NotificationPreferencesStore()"))
        #expect(settings.contains("EPSectionHeading(NotificationPreferenceCopy.deliveryHeading)"))
        #expect(!settings.contains("How I’m notified"), "the old heading and footer are gone")
    }
}
