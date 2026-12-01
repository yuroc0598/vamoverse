import SwiftUI
import VamoKit

struct CalendarScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.openURL) private var openURL
    @State private var confirmReset = false

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.calendarFeed) }) { feed, reload in
            Form {
                Section {
                    Button { openURL(feed.webcalUrl) } label: { Label(Labels.shared.calendar("apple"), systemImage: "calendar.badge.plus") }
                        .accessibilityIdentifier("calendar.apple")
                    Button { openURL(feed.googleUrl) } label: { Label(Labels.shared.calendar("google"), systemImage: "globe") }
                    Button {
                        UIPasteboard.general.url = feed.httpsUrl
                        toasts.success(Labels.shared.calendar("copied"))
                    } label: { Label(Labels.shared.calendar("copy"), systemImage: "doc.on.doc") }
                        .accessibilityIdentifier("calendar.copy")
                } footer: {
                    Text("\(Labels.shared.calendar("why")) \(Labels.shared.calendar("googleDelay"))")
                }
                Section {
                    Button(Labels.shared.calendar("reset"), role: .destructive) { confirmReset = true }.accessibilityIdentifier("calendar.reset")
                } footer: {
                    Text(Labels.shared.calendar("private"))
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
