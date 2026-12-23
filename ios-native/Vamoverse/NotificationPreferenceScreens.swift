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
            let loaded: NotificationPreferences = try await session.api.run(.getNotificationPreferences, NoInput())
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
            do throws(APIError) { let done: NotificationPreferences = try await session.api.run(.updateNotificationPreferences, patch); saved = done } catch { failure = error }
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
    var minHeight: CGFloat = EmeraldPearl.Geometry.cardRowHeight

    var body: some View {
        EPRowLabel(title: title, emphasis: true, minHeight: minHeight) {
            Toggle(title, isOn: Binding(get: { isOn }, set: change))
                .labelsHidden()
                .tint(EP.green)
                .toggleStyle(EPToggleStyle(showLabel: false))
                .frame(width: 51)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

struct BorderlessCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous)
        VStack(spacing: 0) { content }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .background(shape.fill(EP.white))
            .clipShape(shape)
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
                BorderlessCard {
                    ForEach(NotificationActivity.allCases, id: \.rawValue) { row in
                        if row.rawValue > 0 { EPCardDivider() }
                        NotificationPreferenceToggleRow(title: row.title, isOn: row.isOn(in: preferences), identifier: "notifications.\(row.rawValue)") {
                            store.set(row.patch($0), session: session, toasts: toasts)
                        }
                    }
                    EPCardDivider()
                    Button { reminders = true } label: {
                        EPRowLabel(title: NotificationPreferenceCopy.remindersTitle, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight) { EPChevron() }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("notifications.reminders")
                    EPCardDivider()
                    Button { quiet = true } label: {
                        EPRowLabel(title: NotificationPreferenceCopy.quietTitle, subtitle: preferences.quietSummary, emphasis: true, minHeight: EmeraldPearl.Geometry.cardRowHeight) { EPChevron() }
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
                Text("Couldn’t load these settings.").font(.subheadline).epText(.secondary)
                Button("Try again") { Task { await store.load(session) } }
                    .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                    .accessibilityIdentifier("notifications.retry")
            }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
        }
    }
}

struct NotificationRemindersScreen: View {
    @Environment(\.dismiss) private var dismiss
    let store: NotificationPreferencesStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: NotificationPreferenceCopy.remindersTitle, back: { dismiss() })
        }) {
            if let preferences = store.preferences {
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
            } else if store.loadFailed {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Couldn’t load these settings.").font(.subheadline).epText(.secondary)
                    Button("Try again") { Task { await store.load(session) } }
                        .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                        .accessibilityIdentifier("reminders.retry")
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
        }
        .task { await store.load(session) }
        .toolbar(.hidden, for: .navigationBar)
    }
}

struct NotificationQuietHoursScreen: View {
    @Environment(\.dismiss) private var dismiss
    let store: NotificationPreferencesStore
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: NotificationPreferenceCopy.quietTitle, back: { dismiss() })
        }) {
            if let preferences = store.preferences {
            ScrollView {
                EPGroupedCard {
                    NotificationPreferenceToggleRow(title: NotificationPreferenceCopy.quietTitle, isOn: preferences.quietHours, identifier: "quiet.toggle", change: {
                        store.set(NotificationPreferencesPatch(quietHours: $0), session: session, toasts: toasts)
                    }, minHeight: 49)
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
            } else if store.loadFailed {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Couldn’t load these settings.").font(.subheadline).epText(.secondary)
                    Button("Try again") { Task { await store.load(session) } }
                        .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                        .accessibilityIdentifier("quiet.retry")
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
        }
        .task { await store.load(session) }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func timeRow(_ title: String, clock: String, identifier: String, patch: @escaping (String) -> NotificationPreferencesPatch) -> some View {
        FormDateTimeRow(label: title, selection: Binding(get: { Self.date(clock) }, set: { store.set(patch(Self.clock($0)), session: session, toasts: toasts) }),
                        components: [.hourAndMinute], identifier: identifier, compact: true)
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
