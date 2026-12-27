import SwiftUI
import VamoKit

struct AddToGroupSheet: View {
    let playerId: String
    let chats: [ClientDetail.AddableGroupChat]
    let added: @MainActor () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var memberUserId: String?
    @State private var failed = false
    @State private var adding: String?

    var body: some View {
        VStack(spacing: 0) {
            EPModalTitleBand(title: "Add to a group")
            Group {
                if let member = memberUserId {
                    if chats.isEmpty {
                        Text("No other group yet. Make one with + in Chat.")
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 17)
                            .padding(.vertical, 12)
                            .accessibilityIdentifier("student.groupadd.empty")
                    } else {
                        ScrollView {
                            VStack(spacing: 0) {
                                ForEach(chats) { chat in
                                    Button { Task { await add(chat, member: member) } } label: {
                                        HStack(spacing: 12) {
                                            if adding == chat.threadId {
                                                ProgressView()
                                                    .frame(width: 20)
                                            }
                                            Text(chat.title).fontWeight(.medium)
                                            Spacer(minLength: 8)
                                            RowChevron()
                                        }
                                        .frame(maxWidth: .infinity, minHeight: 55, alignment: .leading)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(adding != nil)
                                    .accessibilityIdentifier("student.groupadd.\(chat.threadId)")
                                }
                            }
                            .padding(.horizontal, 17)
                        }
                    }
                } else if failed {
                    ContentUnavailableView("Could not load the groups.", systemImage: "exclamationmark.triangle")
                        .accessibilityIdentifier("student.groupadd.failed")
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity, minHeight: 120)
                        .accessibilityIdentifier("student.groupadd.loading")
                }
            }
        }
        .task { await load() }
        .epSheetPresentation(height: 370)
        .toolbar(.hidden, for: .navigationBar)
        .toastLayer(toasts)
    }

    private func load() async {
        do throws(APIError) {
            let clients: [Client] = try await session.api.allPages(.listClients, ClientsListInput(includeArchived: false, booked: false))
            memberUserId = clients.first { $0.playerId == playerId }?.contactUserId
            if memberUserId == nil { failed = true }
        } catch {
            session.handle(error)
            failed = true
        }
    }

    private func add(_ chat: ClientDetail.AddableGroupChat, member: String) async {
        adding = chat.threadId
        defer { adding = nil }
        do throws(APIError) {
            _ = try await session.api.run(.addThreadMembers, AddGroupMembersInput(threadId: chat.threadId, userIds: [member]))
        } catch {
            session.handle(error)
            toasts.error(error)
            return
        }
        toasts.success("Added to \(chat.title).")
        dismiss()
        added()
    }
}
