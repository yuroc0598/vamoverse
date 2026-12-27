import SwiftUI
import VamoKit

struct EventRefundsScreen: View {
    let eventId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var asking: EventRefundRow?

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getEventRefunds, EventRefundsInput(eventId: eventId)) }) { refunds, reload in
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: EventRefundCopy.title, back: { dismiss() }, subtitle: refunds.title)
            }) {
                List {
                    if let headline = refunds.headline {
                        Text(headline).font(.subheadline).epText(.primary)
                            .accessibilityIdentifier("refunds.headline")
                    }
                    ForEach(Array(refunds.days.dropFirst().enumerated()), id: \.offset) { _, day in
                        Text(day.headline).font(.subheadline).epText(.secondary)
                    }
                    if refunds.days.isEmpty && refunds.rows.isEmpty {
                        Text(EventRefundCopy.empty).font(.subheadline).epText(.secondary)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .accessibilityIdentifier("refunds.empty")
                    }
                    ForEach(refunds.rows) { row in
                        HStack(spacing: 10) {
                            Avatar(name: row.playerName, photoUrl: row.photoUrl, size: 32)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.playerName).font(.subheadline.weight(.semibold)).epText(.primary)
                                Text(row.line).font(.caption).epText(.secondary)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            if let mark = row.markSent {
                                Button(mark.button) { asking = row }
                                    .buttonStyle(EPButtonStyle(role: .outlined, fillsWidth: false))
                                    .accessibilityIdentifier("refunds.markSent.\(row.registrationId)")
                            }
                        }
                        .accessibilityIdentifier("refunds.row.\(row.registrationId)")
                    }
                }
                .refreshable { await reload() }
            }
            .fullScreenCover(isPresented: Binding { asking != nil } set: { if !$0 { asking = nil } }) {
                if let row = asking, let mark = row.markSent {
                    SentQuestionBox(title: mark.title, message: mark.body,
                                    options: [(id: "yes", label: mark.button)], backTitle: EventRefundCopy.back,
                                    onPick: { _ in asking = nil; Task { await send(row, reload: reload) } },
                                    onBack: { asking = nil })
                    .presentationBackground(.clear)
                }
            }
        }
    }

    private func send(_ row: EventRefundRow, reload: @MainActor () async -> Void) async {
        guard let mark = row.markSent else { return }
        guard let output: JSONValue = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.runAction(mark.request.method, mark.request.path, mark.request.body, as: JSONValue.self)
        }) else { return }
        if case .object(let fields) = output, case .string(let message)? = fields["message"], !message.isEmpty {
            toasts.success(message)
        } else {
            toasts.success(EventRefundCopy.sentNotice(parentName: row.parentName))
        }
        await reload()
    }
}
