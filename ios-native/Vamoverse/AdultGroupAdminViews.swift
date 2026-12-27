import SwiftUI
import VamoKit

private struct AdultGroupMemberRow: View {
    let member: AdultGroupMember

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: member.label, photoUrl: member.photoUrl, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(member.label).font(.body)
                if let username = member.username, !username.isEmpty {
                    Text("@\(username)").font(.footnote).epText(.secondary)
                }
            }
            Spacer(minLength: 8)
            if member.admin {
                Text(AdultGroupCopy.admin).font(.caption.weight(.semibold)).epText(.secondary)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Capsule().fill(EP.tintMint))
                    .accessibilityIdentifier("group.member.admin")
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .combine)
        .epRow()
    }
}

private struct AdultGroupBannerRow: View {
    let banner: AdultGroupAdminFlow.Banner

    var body: some View {
        Text(banner.text)
            .font(.subheadline)
            .foregroundStyle({ if case .error = banner { return EP.text(.destructive, on: .white) } else { return EP.text(.secondary, on: .white) } }())
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("group.admin.banner")
    }
}

struct AdultGroupDetailsBody: View {
    let state: AdultGroupAdminState
    let actions: AdultGroupAdminActions
    let refresh: @MainActor () async -> Void
    @State private var flow = AdultGroupAdminFlow()
    @State private var renaming = false
    @State private var draft = ""

    var body: some View {
        Section {
            if state.canRename {
                Button { draft = state.title; renaming = true } label: { Text(AdultGroupAdminCopy.renameRow).epText(.accent).frame(minHeight: 44, alignment: .leading) }
                    .epRow()
                    .disabled(flow.isBusy)
                    .accessibilityIdentifier("group.rename")
                    .id(state.threadId)
                    .sheet(isPresented: $renaming) {
                        AdultGroupRenameSheet(draft: $draft, error: flow.banner, busy: flow.isBusy) {
                            Task { await rename() }
                        } cancel: { renaming = false }
                    }
            }
            ForEach(state.members) { member in
                AdultGroupMemberRow(member: member)
            }
        } header: { SageCopy {
            Text("\(AdultGroupAdminCopy.members) (\(state.memberCount))").accessibilityIdentifier("group.members").font(.subheadline.weight(.semibold)).epText(.primary)
        } } footer: { SageCopy {
            if let banner = flow.banner { AdultGroupBannerRow(banner: banner) }
        } }
    }

    private func rename() async {
        guard let ticket = flow.beginRename(draft, state: state) else {
            if flow.banner == nil { renaming = false }
            return
        }
        let outcome = await actions.rename(ticket.action.renameName ?? "")
        switch flow.finish(ticket, outcome, current: state.threadId) {
        case .refresh:
            if case .done = outcome { renaming = false }
            await refresh()
        case .left, .none: break
        }
    }
}

private extension AdultGroupAdminFlow.Action {
    var renameName: String? {
        if case .rename(let name) = self { return name }
        return nil
    }
}

private struct AdultGroupRenameSheet: View {
    @Binding var draft: String
    let error: AdultGroupAdminFlow.Banner?
    let busy: Bool
    let save: @MainActor () -> Void
    let cancel: @MainActor () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(AdultGroupAdminCopy.renameField, text: $draft, prompt: Text(AdultGroupAdminCopy.renameField).foregroundStyle(SagePaint.secondaryText))
                        .textInputAutocapitalization(.words)
                        .submitLabel(.done)
                        .onSubmit { save() }
                        .accessibilityIdentifier("group.rename.field")
                } footer: { SageCopy {
                    if let error { AdultGroupBannerRow(banner: error) }
                } }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(AdultGroupAdminCopy.renameTitle)
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(AdultGroupAdminCopy.cancel) { cancel() }.accessibilityIdentifier("group.rename.cancel")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(AdultGroupAdminCopy.save) { save() }
                        .disabled(busy || !AdultGroupName.isValid(draft))
                        .accessibilityIdentifier("group.rename.save")
                }
            }
        }
        .presentationDetents([.medium])
        .epModalSheet()
        .interactiveDismissDisabled(busy)
    }
}

struct AdultGroupSettingsAdminSection: View {
    let state: AdultGroupAdminState
    let actions: AdultGroupAdminActions
    let refresh: @MainActor () async -> Void
    let openAddPeople: () -> Void
    @State private var flow = AdultGroupAdminFlow()
    @State private var removing: AdultGroupMember?

    var body: some View {
        Group {
            if state.isAdmin {
                Section {
                    Button { openAddPeople() } label: {
                        LocalPushLabel { Text(AdultGroupAdminCopy.addPeople).epText(.primary).frame(minHeight: 44, alignment: .leading) }
                    }
                    .buttonStyle(.plain)
                    .epRow()
                    .disabled(!state.canAdd || flow.isBusy)
                    .accessibilityIdentifier("group.add")
                } header: { SageCopy {
                    Text(AdultGroupAdminCopy.adminHeader).epText(.secondary)
                } } footer: { SageCopy {
                    VStack(alignment: .leading, spacing: 6) {
                        if state.admissionsAvailable == false { Text(AdultGroupCopy.addUnavailable).epText(.secondary).accessibilityIdentifier("group.add.unavailable") }
                        else if state.members.count >= AdultGroupLimits.membersMax { Text(AdultGroupCopy.full).epText(.secondary).accessibilityIdentifier("group.add.full") }
                        if let banner = flow.banner { AdultGroupBannerRow(banner: banner) }
                    }
                } }
                let removable = state.members.filter { state.canRemove($0) }
                if !removable.isEmpty {
                    Section {
                        ForEach(removable) { member in
                            HStack(spacing: 12) {
                                AdultGroupMemberRow(member: member)
                                Button(role: .destructive) { removing = member } label: { Text(AdultGroupAdminCopy.remove).foregroundStyle(SagePaint.destructive) }
                                    .buttonStyle(.borderless)
                                    .frame(minWidth: 44, minHeight: 44)
                                    .accessibilityLabel("\(AdultGroupAdminCopy.remove) \(member.label)")
                                    .accessibilityIdentifier("group.remove")
                            }
                            .epRow()
                        }
                    } header: { SageCopy {
                        Text(AdultGroupAdminCopy.removeHeader).epText(.secondary)
                    } }
                }
            }
        }
        .disabled(flow.isBusy)
        .id(state.threadId)
        .overlay {
            if let member = removing {
                EPConfirmCard(
                    title: "\(AdultGroupAdminCopy.remove) \(member.label)?",
                    message: nil,
                    actionLabel: AdultGroupAdminCopy.remove,
                    cardId: "group.remove.card",
                    goId: "group.remove.confirm",
                    backId: "group.remove.cancel",
                    onAction: { Task { await remove(member) } },
                    onBack: { removing = nil },
                    backLabel: AdultGroupAdminCopy.cancel
                )
            }
        }
    }

    private func remove(_ member: AdultGroupMember) async {
        removing = nil
        guard let ticket = flow.beginRemove(member, state: state) else { return }
        let outcome = await actions.remove(member.ref)
        if flow.finish(ticket, outcome, current: state.threadId) == .refresh { await refresh() }
    }
}

struct AdultGroupPostingSection: View {
    let state: AdultGroupAdminState
    let actions: AdultGroupAdminActions
    let refresh: @MainActor () async -> Void
    @State private var flow = AdultGroupAdminFlow()

    var body: some View {
        Section {
            Picker(AdultGroupAdminCopy.posting, selection: Binding(get: { state.posting }, set: { choice in Task { await setPosting(choice) } })) {
                ForEach(AdultGroupPosting.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .disabled(!state.canSetPosting || flow.isBusy)
            .accessibilityIdentifier("group.posting")
        } footer: { SageCopy {
            if let banner = flow.banner { AdultGroupBannerRow(banner: banner) }
        } }
        .id(state.threadId)
    }

    private func setPosting(_ choice: AdultGroupPosting) async {
        guard let ticket = flow.beginPosting(choice, state: state) else { return }
        let outcome = await actions.setPosting(choice)
        if flow.finish(ticket, outcome, current: state.threadId) == .refresh { await refresh() }
    }
}

struct AdultGroupLeaveSection: View {
    let state: AdultGroupAdminState
    let actions: AdultGroupAdminActions
    let refresh: @MainActor () async -> Void
    let onLeft: @MainActor () -> Void
    @State private var flow = AdultGroupAdminFlow()
    @State private var confirmingLeave = false

    var body: some View {
        Group {
            if state.showsLeave {
                Section {
                    Button(role: .destructive) { confirmingLeave = true } label: { Text(AdultGroupCopy.leaveGroup).foregroundStyle(SagePaint.destructive).frame(minHeight: 44, alignment: .leading) }
                        .disabled(flow.isBusy)
                        .accessibilityIdentifier("group.leave")
                } footer: { SageCopy {
                    if let banner = flow.banner { AdultGroupBannerRow(banner: banner) }
                } }
            }
        }
        .disabled(flow.isBusy)
        .id(state.threadId)
        .overlay {
            if confirmingLeave {
                EPConfirmCard(
                    title: AdultGroupAdminCopy.leaveTitle,
                    message: AdultGroupAdminCopy.leaveMessage(isAdmin: state.isAdmin),
                    actionLabel: AdultGroupCopy.leaveGroup,
                    cardId: "group.leave.card",
                    goId: "group.leave.confirm",
                    backId: "group.leave.cancel",
                    onAction: { Task { await leave() } },
                    onBack: { confirmingLeave = false },
                    backLabel: AdultGroupAdminCopy.cancel
                )
            }
        }
    }

    private func leave() async {
        guard let ticket = flow.beginLeave(state: state) else { return }
        let outcome = await actions.leave()
        switch flow.finish(ticket, outcome, current: state.threadId) {
        case .left: onLeft()
        case .refresh: await refresh()
        case .none: break
        }
    }
}

struct AdultGroupAddPeopleScreen: View {
    let state: AdultGroupAdminState
    let actions: AdultGroupAdminActions
    let refresh: @MainActor () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var content: AdultGroupPickerContent?
    @State private var selection: AdultGroupPickerSelection
    @State private var flow = AdultGroupAdminFlow()

    init(state: AdultGroupAdminState, actions: AdultGroupAdminActions, refresh: @escaping @MainActor () async -> Void) {
        self.state = state
        self.actions = actions
        self.refresh = refresh
        _selection = State(initialValue: AdultGroupPickerSelection(limit: state.admissionsSlots))
    }

    var body: some View {
        Group {
            switch content {
            case nil:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .empty?:
                ContentUnavailableView(AdultGroupCopy.empty, systemImage: "person.2")
                    .accessibilityIdentifier("group.add.empty")
            case .failed(let message)?:
                ContentUnavailableView {
                    Text(message)
                } actions: {
                    Button(AdultGroupCopy.retry) { Task { await load() } }.accessibilityIdentifier("group.add.retry")
                }
            case .people(let people)?:
                List {
                    Section {
                        ForEach(people) { person in
                            Button { selection.toggle(person.userId) } label: {
                                HStack(spacing: 12) {
                                    Avatar(name: person.name, photoUrl: person.photoUrl, size: 40)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(person.name).foregroundStyle(.primary)
                                        if let username = person.username, !username.isEmpty { Text("@\(username)").font(.footnote).foregroundStyle(SagePaint.secondaryText) }
                                    }
                                    Spacer(minLength: 8)
                                    Image(systemName: selection.contains(person.userId) ? "checkmark.circle.fill" : "circle")
                                        .foregroundStyle(selection.contains(person.userId) ? Color.accentColor : Color.secondary)
                                }
                                .frame(minHeight: 44)
                            }
                            .disabled(flow.isBusy || (!selection.contains(person.userId) && selection.isFull))
                            .accessibilityAddTraits(selection.contains(person.userId) ? .isSelected : [])
                        }
                    } header: { SageCopy {
                        Text(AdultGroupCopy.selected(selection.count)).accessibilityIdentifier("group.add.count")
                    } } footer: { SageCopy {
                        if let banner = flow.banner { AdultGroupBannerRow(banner: banner) }
                    } }
                }
            }
        }
        .navigationTitle(AdultGroupAdminCopy.addPeople)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(AdultGroupAdminCopy.addConfirm) { Task { await add() } }
                    .disabled(selection.isEmpty || flow.isBusy)
                    .accessibilityIdentifier("group.add.confirm")
            }
        }
        .task { await load() }
    }

    private func load() async {
        content = nil
        let fresh = AdultGroupPickerContent.from(await actions.candidates())
        if case .people(let people) = fresh { selection.keep(only: people) }
        content = fresh
    }

    private func add() async {
        guard let ticket = flow.beginAdd(selection.ids, state: state) else { return }
        let outcome = await actions.add(selection.ids)
        switch flow.finish(ticket, outcome, current: state.threadId) {
        case .refresh:
            await refresh()
            if case .done = outcome { dismiss() }
        case .left, .none: break
        }
    }
}
