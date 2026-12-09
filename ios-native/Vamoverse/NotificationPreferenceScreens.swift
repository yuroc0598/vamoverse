import SwiftUI
import VamoKit

@MainActor @Observable
final class NotificationPreferencesStore {
    private(set) var preferences: NotificationPreferences?
    private(set) var loadFailed = false
    private var pending = 0
    private var version = 0

    func load(_ session: SessionStore) async {
        let signIn = session.signInGeneration
        let seen = version
        do throws(APIError) {
            let loaded = try await session.api.run(.notificationsPreferences, NoInput())
            guard signIn == session.signInGeneration, seen == version else { return }
            if pending == 0 { preferences = loaded }
            loadFailed = false
        } catch {
            guard signIn == session.signInGeneration, !error.isSuperseded else { return }
            if preferences == nil { loadFailed = true }
        }
    }

    func set(_ patch: NotificationPreferencesPatch, session: SessionStore, toasts: Toasts) {
        guard let before = preferences else { return }
        let signIn = session.signInGeneration
        preferences = before.applying(patch)
        pending += 1
        version += 1
        Task { @MainActor in
            var saved: NotificationPreferences?
            var failure: APIError?
            do throws(APIError) { saved = try await session.api.run(.notificationsSetPreferences, patch) } catch { failure = error }
            pending -= 1
            guard signIn == session.signInGeneration else { return }
            if let saved {
                if pending == 0 { preferences = saved }
                return
            }
            if let failure, !failure.isSuperseded {
                session.handle(failure)
                toasts.error(failure)
            }
            if pending == 0 { await load(session) }
        }
    }
}

struct NotificationPreferenceToggleRow: View {
    let title: String
    let isOn: Bool
    let identifier: String
    let change: (Bool) -> Void

    var body: some View {
        EPRowLabel(title: title) {
            Toggle(title, isOn: Binding(get: { isOn }, set: change))
                .labelsHidden()
                .tint(EP.green)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

struct NotificationPreferenceSections: View {
    let store: NotificationPreferencesStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var reminders = false
    @State private var quiet = false

    var body: some View {
        if let preferences = store.preferences {
            VStack(alignment: .leading, spacing: 8) {
                EPSectionHeading(NotificationPreferenceCopy.activityHeading)
                EPGroupedCard {
                    ForEach(NotificationActivity.allCases, id: \.rawValue) { row in
                        if row.rawValue > 0 { EPCardDivider() }
                        NotificationPreferenceToggleRow(title: row.title, isOn: row.isOn(in: preferences), identifier: "notifications.\(row.rawValue)") {
                            store.set(row.patch($0), session: session, toasts: toasts)
                        }
                    }
                    EPCardDivider()
                    Button { reminders = true } label: {
                        EPRowLabel(title: NotificationPreferenceCopy.remindersTitle) { EPChevron() }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("notifications.reminders")
                    EPCardDivider()
                    Button { quiet = true } label: {
                        EPRowLabel(title: NotificationPreferenceCopy.quietTitle, subtitle: preferences.quietSummary) { EPChevron() }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("notifications.quietHours")
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
            .navigationDestination(isPresented: $reminders) { NotificationRemindersScreen(store: store) }
            .navigationDestination(isPresented: $quiet) { NotificationQuietHoursScreen(store: store) }
        } else if store.loadFailed {
            VStack(alignment: .leading, spacing: 8) {
                Text("I couldn’t load these settings.").font(.subheadline).epText(.secondary)
                Button("Try again") { Task { await store.load(session) } }
                    .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                    .accessibilityIdentifier("notifications.retry")
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
        }
    }
}

struct NotificationRemindersScreen: View {
    let store: NotificationPreferencesStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        let preferences = store.preferences ?? .defaults
        EPScreen(title: NotificationPreferenceCopy.remindersTitle) {
            ScrollView {
                EPGroupedCard {
                    NotificationPreferenceToggleRow(title: NotificationPreferenceCopy.reminder24hTitle, isOn: preferences.reminder24h, identifier: "reminders.24h") {
                        store.set(NotificationPreferencesPatch(reminder24h: $0), session: session, toasts: toasts)
                    }
                    EPCardDivider()
                    NotificationPreferenceToggleRow(title: NotificationPreferenceCopy.reminder2hTitle, isOn: preferences.reminder2h, identifier: "reminders.2h") {
                        store.set(NotificationPreferencesPatch(reminder2h: $0), session: session, toasts: toasts)
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
        }
        .task { await store.load(session) }
    }
}

struct NotificationQuietHoursScreen: View {
    let store: NotificationPreferencesStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        let preferences = store.preferences ?? .defaults
        EPScreen(title: NotificationPreferenceCopy.quietTitle) {
            ScrollView {
                EPGroupedCard {
                    NotificationPreferenceToggleRow(title: NotificationPreferenceCopy.quietTitle, isOn: preferences.quietHours, identifier: "quiet.toggle") {
                        store.set(NotificationPreferencesPatch(quietHours: $0), session: session, toasts: toasts)
                    }
                    if preferences.quietHours {
                        EPCardDivider()
                        timeRow(NotificationPreferenceCopy.quietFromTitle, clock: preferences.quietFrom, identifier: "quiet.from") { NotificationPreferencesPatch(quietFrom: $0) }
                        EPCardDivider()
                        timeRow(NotificationPreferenceCopy.quietToTitle, clock: preferences.quietTo, identifier: "quiet.to") { NotificationPreferencesPatch(quietTo: $0) }
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                .padding(.vertical, 12)
            }
        }
        .task { await store.load(session) }
    }

    private func timeRow(_ title: String, clock: String, identifier: String, patch: @escaping (String) -> NotificationPreferencesPatch) -> some View {
        EPRowLabel(title: title) {
            EPFieldBox {
                DatePicker(title, selection: Binding(get: { Self.date(clock) }, set: { store.set(patch(Self.clock($0)), session: session, toasts: toasts) }), displayedComponents: .hourAndMinute)
                    .labelsHidden()
                    .accessibilityIdentifier(identifier)
            }
        }
    }

    private static func date(_ clock: String) -> Date {
        let minutes = NotificationPreferences.minutes(clock) ?? 0
        return Calendar.current.date(bySettingHour: minutes / 60, minute: minutes % 60, second: 0, of: Date()) ?? Date()
    }

    private static func clock(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return NotificationPreferences.clock(minutes: (parts.hour ?? 0) * 60 + (parts.minute ?? 0))
    }
}
