import SwiftUI
import VamoKit

struct CalendarScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.openURL) private var openURL
    @State private var confirmReset = false

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.calendarFeed) }) { feed, reload in
            let links = CalendarSyncLinks(feed: feed)
            Form {
                Section {
                    Text(Labels.shared.calendar("why")).font(.subheadline).foregroundStyle(.secondary)
                }
                Section(CalendarSyncCopy.appleHeading) {
                    Button { openURL(links.apple) } label: { Label(Labels.shared.calendar("apple"), systemImage: "calendar.badge.plus").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.apple")
                }
                Section {
                    Button { openURL(links.google) } label: { Label(Labels.shared.calendar("google"), systemImage: "globe").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.google")
                } header: {
                    Text(CalendarSyncCopy.googleHeading)
                } footer: {
                    Text(Labels.shared.calendar("googleDelay"))
                }
                Section {
                    Text(CalendarSyncCopy.outlookInstruction).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("calendar.outlook.instruction")
                    Button {
                        UIPasteboard.general.url = links.outlookCopy
                        toasts.success(Labels.shared.calendar("copied"))
                    } label: { Label(Labels.shared.calendar("copy"), systemImage: "doc.on.doc").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.copy")
                } header: {
                    Text(CalendarSyncCopy.outlookHeading)
                } footer: {
                    Text(Labels.shared.calendar("private"))
                }
                Section {
                    Button(Labels.shared.calendar("reset"), role: .destructive) { confirmReset = true }
                        .frame(minHeight: 44, alignment: .leading)
                        .accessibilityIdentifier("calendar.reset")
                }
            }
            .alert(Labels.shared.calendar("reset"), isPresented: $confirmReset) {
                Button("Keep it", role: .cancel) {}
                Button("Reset", role: .destructive) {
                    Task {
                        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.calendarResetFeed) }) != nil {
                            toasts.success("New link ready")
                            await reload()
                        }
                    }
                }
            } message: {
                Text(Labels.shared.calendar("resetConfirm"))
            }
        }
        .navigationTitle(Labels.shared.calendar("title"))
    }
}
