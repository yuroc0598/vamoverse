import SwiftUI
import VamoKit

struct ChatScreen: View {
    let account: Account

    var body: some View {
        MessagesScreen()
            .toolbar {
                if account.isProvider {
                    ToolbarItem(placement: .topBarLeading) {
                        NavigationLink(value: AppLink.invite) { Text("Invite").frame(minWidth: 44, minHeight: 44) }
                            .accessibilityIdentifier("chat.invite")
                    }
                }
            }
    }
}

struct LessonsScreen: View {
    let kind: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private var hitting: Bool { kind == "hitting" }
    private var addLink: AppLink { hitting ? .newOffering(kind: "hitting") : .newOffering() }
    private var addLabel: String { hitting ? "Add paid hitting" : "Add a lesson" }

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.offeringsAll, OfferingsAllInput(kind: kind)) }) { data, reload in
            List {
                Section("Current") {
                    if data.current.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary).accessibilityIdentifier("lessons.empty") }
                    ForEach(data.current) { row($0) }
                }
                if !data.past.isEmpty {
                    Section("Past") { ForEach(data.past) { row($0) } }
                }
                Section {
                    Button { navigator.open(addLink, isProvider: true) } label: {
                        Label(addLabel, systemImage: "plus.circle").frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("offerings.add")
                }
            }
            .refreshable { await reload() }
        }
        .navigationTitle(hitting ? "Paid hitting" : "Lessons")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ item: LessonItem) -> some View {
        NavigationLink(value: item.isEvent ? AppLink.manageEvent(id: item.id) : AppLink.offering(id: item.id)) {
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(item.title).fontWeight(.medium)
                    Spacer()
                    if let status = item.statusLabel { StatusBadge(text: status, variant: "muted") }
                }
                Text(item.isEvent ? "\(item.kindLabel) · \(item.summary)" : item.summary).font(.subheadline).foregroundStyle(.secondary)
                if let series = item.seriesText { Text(series).font(.caption).foregroundStyle(.secondary) }
                Text(item.cancelText).font(.caption).foregroundStyle(.secondary)
            }
        }
        .accessibilityIdentifier(item.isEvent ? "lessons.event" : "offerings.row")
    }
}
