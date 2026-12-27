import SwiftUI
import VamoKit

struct ClassChatAddPeopleScreen: View {
    let threadId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var people: [AdultGroupPerson]?
    @State private var failed = false
    @State private var picked = Set<String>()
    @State private var busy = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ClassChatPeopleCopy.addPeople, back: { dismiss() })
        }) {
            Group {
                if let people {
                    if people.isEmpty {
                        Text(ClassChatPeopleCopy.noMore).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity).padding(.vertical, 24)
                            .accessibilityIdentifier("classchat.add.empty")
                    } else {
                        List {
                            ForEach(people) { person in pickerRow(person) }
                            Button(ClassChatPeopleCopy.add) { Task { await add() } }
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .buttonStyle(EPButtonStyle(role: .primary))
                                .disabled(busy)
                                .accessibilityIdentifier("classchat.add.confirm")
                        }
                        .listStyle(.plain)
                    }
                } else if failed {
                    VStack(spacing: 12) {
                        Text(GroupChatCopy.membershipFailed).epText(.secondary)
                        Button(GroupChatCopy.tryAgain) { failed = false; Task { await load() } }
                            .accessibilityIdentifier("classchat.add.retry")
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 24)
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 44)
                        .accessibilityIdentifier("classchat.add.loading")
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .task { await load() }
    }

    private func pickerRow(_ person: AdultGroupPerson) -> some View {
        let checked = picked.contains(person.userId)
        return Button {
            if checked { picked.remove(person.userId) } else { picked.insert(person.userId) }
        } label: {
            HStack(spacing: 12) {
                Avatar(name: person.name, photoUrl: person.photoUrl, size: 40)
                Text(person.name).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(1)
                Spacer(minLength: 0)
                ZStack {
                    Circle().strokeBorder(checked ? EP.green : EP.hairline, lineWidth: 2).frame(width: 24, height: 24)
                    if checked {
                        Circle().fill(EP.green).frame(width: 24, height: 24)
                        Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(Color.white)
                    }
                }
                .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(checked ? "picked" : "not picked")
        .accessibilityIdentifier("classchat.add.\(person.userId)")
    }

    private func load() async {
        do throws(APIError) {
            let found: AdultGroupPeople = try await session.api.run(.listChatGroupPeople, NoInput())
            let members: ClassChatMembers = try await session.api.run(.listClassChatMembers, ThreadIdInput(threadId: threadId))
            people = ClassChatPeople.candidates(found.people, members: members.members, me: session.account?.userId)
        } catch {
            failed = true
        }
    }

    private func add() async {
        guard !picked.isEmpty else { toasts.alert = ClassChatPeopleCopy.pickSomeone; return }
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let _: AddGroupMembersResult = try await session.api.run(.addThreadMembers, AddGroupMembersInput(threadId: threadId, userIds: Array(picked)), idempotencyKey: UUID().uuidString.lowercased())
            session.dataChanged()
            toasts.success(ClassChatPeopleCopy.added)
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}

struct ClassChatRemovePeopleScreen: View {
    let threadId: String
    let classTitle: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var members: [ClassChatMember]?
    @State private var failed = false
    @State private var asking: ClassChatMember?
    @State private var busy = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ClassChatPeopleCopy.removePeople, back: { dismiss() })
        }) {
            Group {
                if let members {
                    let rows = ClassChatPeople.removable(members)
                    if rows.isEmpty {
                        Text(ClassChatPeopleCopy.noMembers).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity).padding(.vertical, 24)
                            .accessibilityIdentifier("classchat.remove.empty")
                    } else {
                        List(rows) { member in memberRow(member) }
                            .listStyle(.plain)
                    }
                } else if failed {
                    VStack(spacing: 12) {
                        Text(GroupChatCopy.membershipFailed).epText(.secondary)
                        Button(GroupChatCopy.tryAgain) { failed = false; Task { await load() } }
                            .accessibilityIdentifier("classchat.remove.retry")
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 24)
                } else {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 44)
                        .accessibilityIdentifier("classchat.remove.loading")
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .overlay {
            if let asking {
                EPConfirmCard(
                    title: ClassChatPeopleCopy.removeTitle(firstName(asking.label)),
                    message: ClassChatPeopleCopy.removeMessage(firstName(asking.label), classTitle: classTitle),
                    actionLabel: ClassChatPeopleCopy.removeFromChat,
                    cardId: "classchat.remove.card",
                    goId: "classchat.remove.go",
                    backId: "classchat.remove.back",
                    onAction: { Task { await remove(asking) }; self.asking = nil },
                    onBack: { self.asking = nil }
                )
            }
        }
        .task { await load() }
    }

    private func firstName(_ label: String) -> String {
        String(label.split(separator: " ").first ?? Substring(label))
    }

    @ViewBuilder
    private func memberRow(_ member: ClassChatMember) -> some View {
        let body = HStack(spacing: 12) {
            Avatar(name: member.label, photoUrl: member.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 1) {
                Text(member.label).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(1)
                if let line = ClassChatPeople.parentLine(member.players.map(\.name)) {
                    Text(line).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if member.ref != nil {
                Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        if member.ref != nil {
            Button { asking = member } label: { body }
                .buttonStyle(.plain)
                .accessibilityIdentifier("classchat.remove.\(member.ref ?? member.label)")
        } else {
            body
        }
    }

    private func load() async {
        do throws(APIError) {
            let found: ClassChatMembers = try await session.api.run(.listClassChatMembers, ThreadIdInput(threadId: threadId))
            members = found.members
        } catch {
            failed = true
        }
    }

    private func remove(_ member: ClassChatMember) async {
        guard let ref = member.ref, !busy else { return }
        busy = true
        defer { busy = false }
        do throws(APIError) {
            let _: Ignored = try await session.api.run(.removeThreadMember, RemoveGroupMemberInput(threadId: threadId, memberRef: ref))
            session.dataChanged()
            toasts.success(ClassChatPeopleCopy.removed)
            await load()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}
