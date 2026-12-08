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
                    Text(Labels.shared.calendar("why")).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                Section(header: SageHeader(CalendarSyncCopy.appleHeading)) {
                    Button { openURL(links.apple) } label: { Label(Labels.shared.calendar("apple"), systemImage: "calendar.badge.plus").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.apple")
                }
                Section {
                    Button { openURL(links.google) } label: { Label(Labels.shared.calendar("google"), systemImage: "globe").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.google")
                } header: { SageCopy {
                    Text(CalendarSyncCopy.googleHeading)
                } } footer: { SageCopy {
                    Text(Labels.shared.calendar("googleDelay"))
                } }
                Section {
                    Text(CalendarSyncCopy.outlookInstruction).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("calendar.outlook.instruction")
                    Button {
                        UIPasteboard.general.url = links.outlookCopy
                        toasts.success(Labels.shared.calendar("copied"))
                    } label: { Label(Labels.shared.calendar("copy"), systemImage: "doc.on.doc").frame(minHeight: 44, alignment: .leading) }
                        .accessibilityIdentifier("calendar.copy")
                } header: { SageCopy {
                    Text(CalendarSyncCopy.outlookHeading)
                } } footer: { SageCopy {
                    Text(Labels.shared.calendar("private"))
                } }
                Section {
                    Button(role: .destructive) { confirmReset = true } label: { Text(Labels.shared.calendar("reset")).foregroundStyle(SagePaint.destructive) }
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
