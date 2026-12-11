import SwiftUI
import VamoKit

private enum GroupDetailsPush: Hashable {
    case edit
    case announce
    case anchor(String)
}

struct GroupDetailsScreen: View {
    let threadId: String
    let subtitle: String?
    let context: @MainActor () -> GroupContext
    let changed: @MainActor (GroupRecordPage<PinRecord>) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var details: GroupDetails?
    @State private var announcements: GroupRecordPage<AnnouncementRecord>?
    @State private var loadedFor: GroupContext?
    @State private var failed: APIError?
    @State private var loadingMore = false
    @State private var push: GroupDetailsPush?
    @State private var memberAlias: MemberAliasCard?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        Group {
            if let details, let announcements, loadedFor?.accepts(context()) == true {
                content(details, announcements)
            } else if let failed {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
            } else {
                ProgressView()
            }
        }
        .navigationTitle(details?.title ?? GroupDetailsCopy.details)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let subtitle = GroupDetailsLook.subtitle(subtitle) {
                ToolbarItem(placement: .principal) { GroupDetailsTitleView(title: details?.title ?? GroupDetailsCopy.details, subtitle: subtitle).frame(maxWidth: GroupDetailsLook.titleMaxWidth) }
            }
            if let details, let opened = loadedFor, GroupDetailsEdit.offered(details, loaded: opened, current: context()) {
                #if compiler(>=6.2)
                if #available(iOS 26.0, *) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { push = .edit } label: {
                            Text(GroupDetailsEditCopy.edit)
                        }
                        .buttonStyle(EPButtonStyle(role: .secondary, surface: .green, fillsWidth: false, hPadding: 13))
                        .accessibilityIdentifier("details.edit")
                    }
                    .sharedBackgroundVisibility(.hidden)
                } else {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { push = .edit } label: {
                            Text(GroupDetailsEditCopy.edit)
                        }
                        .buttonStyle(EPButtonStyle(role: .secondary, surface: .green, fillsWidth: false, hPadding: 13))
                        .accessibilityIdentifier("details.edit")
                    }
                }
                #else
                ToolbarItem(placement: .topBarTrailing) {
                    Button { push = .edit } label: {
                        Text(GroupDetailsEditCopy.edit)
                    }
                    .buttonStyle(EPButtonStyle(role: .secondary, surface: .green, fillsWidth: false))
                    .accessibilityIdentifier("details.edit")
                }
                #endif
            }
        }
        .task(id: context()) { await load() }
        .navigationDestination(item: $push) { destination($0) }
        .sheet(item: $memberAlias) { card in AliasCardSheet(name: card.name) }
        .onChange(of: context()) { _, _ in push = nil }
    }

    @ViewBuilder private func destination(_ push: GroupDetailsPush) -> some View {
        switch push {
        case .edit:
            if let details, let opened = loadedFor {
                GroupDetailsEditScreen(threadId: threadId, details: details, opened: opened, context: context) { fresh in adopt(fresh) }
            }
        case .announce:
            AnnounceScreen(threadId: threadId, context: context) { change in await posted(change) }
        case .anchor(let target):
            AnchoredMessagesScreen(threadId: threadId, messageId: target, context: context)
        }
    }

    private func content(_ details: GroupDetails, _ announcements: GroupRecordPage<AnnouncementRecord>) -> some View {
        List {
            Section {
                if let time = details.time { fact(GroupDetailsCopy.time, time) }
                if let place = details.place { fact(GroupDetailsCopy.place, place.note.map { "\(place.name) · \($0)" } ?? place.name) }
                fact(GroupDetailsCopy.plan, GroupPlanText.shown(details.plan))
                fact(GroupDetailsCopy.description, details.description ?? GroupDetailsCopy.noDescription)
            }
            Section {
                DetailsNotificationsRow(threadId: threadId, context: context)
            }
            Section {
                if announcements.items.isEmpty {
                    Text(GroupDetailsCopy.noAnnouncements).epText(.secondary).accessibilityIdentifier("details.noAnnouncements")
                        .frame(minHeight: 44, alignment: .leading)
                        .epRow()
                }
                ForEach(announcements.items) { record in
                    row(record)
                        .onAppear { if record.id == announcements.items.last?.id, announcements.next != nil { Task { await more() } } }
                }
            } header: { SageCopy {
                HStack {
                    Text(GroupDetailsCopy.announcements).font(.subheadline.weight(.semibold)).epText(.secondary).textCase(.uppercase)
                    Spacer()
                    if GroupRecords.canAnnounce(details) {
                        Button { push = .announce } label: {
                            Text(GroupDetailsCopy.announce).modifier(GroupAnnounceLabelLook())
                        }
                            .textCase(nil)
                            .frame(minHeight: 44)
                            .accessibilityIdentifier("details.announce")
                    }
                }
            } }
            Section {
                ForEach(Array(details.members.enumerated()), id: \.offset) { index, member in
                    HStack(spacing: 12) {
                        memberFace(index: index, member: member)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(member.label.trimmingCharacters(in: .whitespacesAndNewlines)).fontWeight(.semibold)
                            if member.me || member.coach {
                                Text(member.me ? GroupDetailsCopy.you : GroupDetailsCopy.coach).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                    .frame(maxWidth: .infinity, minHeight: 61, alignment: .leading)
                    .accessibilityIdentifier("details.member")
                    .epRow()
                }
            } header: { SageCopy {
                Text(GroupMembers.heading(details)).accessibilityIdentifier("details.members.heading").font(.subheadline.weight(.semibold)).epText(.secondary).textCase(.uppercase)
            } } footer: { SageCopy {
                if let footer = GroupMembers.footer(details) { Text(footer).epText(.secondary).accessibilityIdentifier("details.members.footer") }
            } }
        }
        .listStyle(.plain)
        .environment(\.defaultMinListRowHeight, 20)
        .refreshable { await load() }
    }

    @ViewBuilder private func memberFace(index: Int, member: GroupDetailsMember) -> some View {
        if GroupMemberTap.isTappable(member) {
            Button { openMember(member) } label: {
                FaceAvatar(face: member.face, size: 30)
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(GroupMemberTap.openLabel(for: member))
            .accessibilityIdentifier("group.member.\(index)")
        } else {
            FaceAvatar(face: member.face, size: 30)
        }
    }

    private func openMember(_ member: GroupDetailsMember) {
        switch GroupMemberTap.action(for: member) {
        case .student(let id):
            navigator.open(.student(id: id), isProvider: session.account?.isProvider ?? false)
        case .player(let id):
            navigator.open(.player(userId: id), isProvider: session.account?.isProvider ?? false)
        case .provider(let slug):
            navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)
        case .aliasCard(let name):
            memberAlias = MemberAliasCard(name: name)
        case .inert:
            break
        }
    }

    @ViewBuilder private func fact(_ label: String, _ value: String) -> some View {
        switch GroupDetailsLook.FactLayout.of(light: true, accessibilitySize: typeSize.isAccessibilitySize) {
        case .sideBySide:
            HStack(alignment: .firstTextBaseline, spacing: GroupDetailsLook.factGap) {
                Text(label).font(.subheadline).epText(.secondary).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                Text(value).multilineTextAlignment(.trailing).fixedSize(horizontal: false, vertical: true).lineLimit(1).frame(maxWidth: .infinity, alignment: .trailing)
            }
            .accessibilityElement(children: .combine)
            .padding(.vertical, 2)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
        case .stacked:
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.caption).epText(.secondary)
                Text(value).fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .padding(.vertical, 2)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
        }
    }

    @ViewBuilder private func row(_ record: AnnouncementRecord) -> some View {
        let line = HStack(alignment: .top, spacing: AnnouncementRowLook.avatarGap) {
            RecordAvatar(author: record.author, size: AnnouncementRowLook.avatarSize)
            VStack(alignment: .leading, spacing: 2) {
                Text(record.text).fixedSize(horizontal: false, vertical: true).fontWeight(.semibold)
                Text(GroupDetailsCopy.announcementLine(when: VamoFormat.dateTime(record.sentAt, timeZone: defaultTimeZone), pinned: record.pinned))
                    .font(.caption).epText(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minHeight: AnnouncementRowLook.minHeight)
        if let target = GroupRecords.jumpTarget(record.jump) {
            Button { push = .anchor(target) } label: { LocalPushLabel { line } }
                .buttonStyle(.plain)
                .accessibilityIdentifier("details.announcement.\(record.id)")
                .epRow()
        } else {
            line.accessibilityIdentifier("details.announcement.\(record.id)")
                .epRow()
        }
    }

    private func load() async {
        let started = context()
        guard started.userId != nil else { return }
        do {
            let fresh = try await session.api.run(.messagesGroupDetails, ThreadIdInput(threadId: threadId))
            guard !Task.isCancelled, started.accepts(context()) else { return }
            details = fresh
            announcements = fresh.announcements
            loadedFor = started
            failed = nil
            changed(fresh.pins)
        } catch {
            guard !Task.isCancelled, started.accepts(context()) else { return }
            session.handle(error)
            if details == nil { failed = error }
        }
    }

    private func adopt(_ fresh: GroupDetails) {
        details = fresh
        announcements = fresh.announcements
        loadedFor = context()
        failed = nil
        changed(fresh.pins)
    }

    private func more() async {
        guard !loadingMore, let current = announcements, let cursor = current.next else { return }
        let started = context()
        loadingMore = true
        defer { loadingMore = false }
        do {
            let page = try await session.api.run(.messagesGroupAnnouncements, GroupAnnouncementsInput(threadId: threadId, after: cursor))
            guard !Task.isCancelled, started.accepts(context()), announcements?.next == cursor else { return }
            announcements = current.appending(page)
        } catch {
            guard started.accepts(context()) else { return }
            session.handle(error)
        }
    }

    private func posted(_ change: PinChange) async {
        changed(change.pins)
        await load()
    }
}

struct AnnounceScreen: View {
    let threadId: String
    let context: @MainActor () -> GroupContext
    let posted: @MainActor (PinChange) async -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft = ""
    @State private var busy = false

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        Form {
            Section {
                MultilineField(label: GroupDetailsCopy.messageLabel, placeholder: GroupDetailsCopy.announcementPlaceholder, text: $draft, lines: 3...8, identifier: "announce.message")
            } header: { SageCopy {
                Text(GroupDetailsCopy.messageLabel).epText(.secondary)
            } }
            Section {
                Text(GroupAnnounceCopy.helper).font(.footnote).epText(.secondary).accessibilityIdentifier("announce.helper")
            }
            Section {
                Button(GroupDetailsCopy.announce) { endEditingThen { Task { await send() } } }
                    .frame(minHeight: 44)
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(busy)
                    .accessibilityIdentifier("announce.send")
            }
        }
        .navigationTitle(GroupDetailsCopy.announce)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func send() async {
        guard let body = GroupRecords.announceBody(draft) else {
            toasts.alert = GroupDetailsCopy.writeFirst
            return
        }
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let started = context()
        do {
            let change = try await session.api.run(.messagesAnnounce, AnnounceInput(threadId: threadId, body: body))
            session.dataChanged()
            guard started.accepts(context()) else { return }
            draft = ""
            toasts.success(GroupAnnounceCopy.success)
            await posted(change)
            dismiss()
        } catch {
            session.handle(error)
            toasts.error(error)
            if GroupRecords.outcomeUnknown(error), started.accepts(context()) {
                if let fresh = try? await session.api.run(.messagesGroupPins, GroupPinsInput(threadId: threadId)),
                   started.accepts(context()) {
                    await posted(PinChange(unchanged: true, pinId: nil, announcementId: nil, messageId: nil, pins: fresh))
                }
            }
        }
    }
}

struct AnnouncementLabel: View {
    var body: some View {
        HStack(spacing: GroupLookSpec.announcementLabelGap) {
            Text(GroupDetailsCopy.pinIcon).accessibilityHidden(true)
            Text(GroupDetailsCopy.announcementLabel)
        }
        .font(.caption2.weight(.bold))
        .foregroundStyle(EP.readable)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, GroupLookSpec.announcementLabelPaddingBottom)
        .overlay(alignment: .bottom) { Rectangle().fill(Color(hex: GroupLookSpec.announcementDivider)).frame(height: 1) }
        .accessibilityIdentifier("message.announcementLabel")
    }
}

struct AnchoredBubbleFill: ViewModifier {
    let mine: Bool
    let announcement: Bool

    func body(content: Content) -> some View {
        if announcement {
            content.modifier(AnnouncementBubbleLook())
        } else {
            content.background(mine ? Color.accentColor.opacity(0.18) : SagePaint.bubble, in: RoundedRectangle(cornerRadius: 16))
        }
    }
}

struct RecordAvatar: View {
    let author: GroupRecordAuthor
    let size: CGFloat

    var body: some View { FaceAvatar(face: author.face, size: size) }
}

private struct GroupAnnounceLabelLook: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if ep {
            content
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(EP.white)
                .padding(.horizontal, GroupDetailsLook.announceHorizontalPadding)
                .frame(minWidth: GroupDetailsLook.announceMinWidth, minHeight: GroupDetailsLook.announceMinHeight)
                .background(EP.green, in: RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))
                .contentShape(RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))
        } else if scheme == .light {
            content
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(EP.white)
                .padding(.horizontal, GroupDetailsLook.announceHorizontalPadding)
                .frame(minWidth: GroupDetailsLook.announceMinWidth, minHeight: GroupDetailsLook.announceMinHeight)
                .background(EP.green, in: RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))
                .contentShape(RoundedRectangle(cornerRadius: GroupDetailsLook.announceCorner))
        } else {
            content
        }
    }
}

private struct MemberAliasCard: Identifiable, Equatable {
    let name: String
    var id: String { name }
}

struct FaceAvatar: View {
    let face: ChatProfileTap.Face
    let size: CGFloat

    var body: some View {
        Group {
            switch face {
            case .none: Color.clear.frame(width: size, height: size)
            case .generated(let name): Avatar(name: name, photoUrl: nil, size: size)
            case .photo(let name, let url): Avatar(name: name, photoUrl: url, size: size)
            }
        }
        .accessibilityHidden(true)
    }
}

struct PinnedMessageScreen: View {
    let record: PinRecord?
    let accepts: @MainActor () -> Bool
    @Environment(\.dismiss) private var dismiss

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        Group {
            if let record, accepts() { content(record) } else { Color.clear.onAppear { dismiss() } }
        }
        .navigationTitle(GroupDetailsCopy.pinnedMessage)
        .navigationBarTitleDisplayMode(.inline)
    }

    private func content(_ record: PinRecord) -> some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        RecordAvatar(author: record.author, size: 32)
                        Text(record.author.label).font(.subheadline.weight(.semibold))
                    }
                    Text(record.displayText).fixedSize(horizontal: false, vertical: true)
                    Text(VamoFormat.dateTime(record.sentAt, timeZone: defaultTimeZone)).font(.caption).foregroundStyle(SagePaint.secondaryText)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("pinned.record")
            }
            Section {
                Button(GroupDetailsCopy.backToChat) { dismiss() }
                    .frame(minHeight: 44)
                    .accessibilityIdentifier("pinned.back")
            }
        }
    }
}

struct AnchoredMessagesScreen: View {
    let threadId: String
    let messageId: String
    let context: @MainActor () -> GroupContext
    @Environment(SessionStore.self) private var session
    @State private var window: AnchoredWindow?
    @State private var loadedFor: GroupContext?
    @State private var failed: APIError?

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        Group {
            if let window, loadedFor?.accepts(context()) == true {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 8) {
                            ForEach(window.messages) { message in
                                bubble(message, anchor: message.id == window.anchorId).id(message.id)
                            }
                        }
                        .padding()
                    }
                    .onAppear { proxy.scrollTo(window.anchorId, anchor: .center) }
                }
            } else if let failed {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
            } else {
                ProgressView()
            }
        }
        .navigationTitle(GroupDetailsCopy.announcements)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: context()) { await load() }
    }

    private func bubble(_ message: ChatMessage, anchor: Bool) -> some View {
        VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
            if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(EP.ink) }
            Group {
                if message.isAnnouncement {
                    VStack(alignment: .leading, spacing: GroupLookSpec.announcementLabelGap) {
                        AnnouncementLabel()
                        Text(message.displayText)
                    }
                } else {
                    Text(message.displayText)
                }
            }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .modifier(AnchoredBubbleFill(mine: message.mine, announcement: message.isAnnouncement))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(anchor ? Color.accentColor : Color.clear, lineWidth: 2))
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(anchor ? "anchored.anchor" : "anchored.message")
    }

    private func load() async {
        let started = context()
        guard started.userId != nil else { return }
        do {
            let fresh = try await session.api.run(.messagesReadAround, ReadAroundInput(threadId: threadId, messageId: messageId))
            guard !Task.isCancelled, started.accepts(context()) else { return }
            window = fresh
            loadedFor = started
            failed = nil
        } catch {
            guard !Task.isCancelled, started.accepts(context()) else { return }
            session.handle(error)
            if window == nil { failed = error }
        }
    }
}

struct PinBarView: View {
    let pins: GroupRecordPage<PinRecord>
    @Binding var index: Int
    let pinsContext: GroupContext?
    let current: @MainActor () -> GroupContext
    let stillShown: @MainActor () -> Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var presented = false
    @State private var openedPinId: String?
    @State private var openedContext: GroupContext?

    var body: some View {
        let count = pins.items.count
        let shown = GroupRecords.clampedIndex(index, count: count)
        if count > 0 {
            let pin = pins.items[shown]
            HStack(spacing: 8) {
                Button {
                    openedPinId = pin.id
                    openedContext = pinsContext
                    presented = true
                } label: {
                    HStack(spacing: 8) {
                        RecordAvatar(author: pin.author, size: GroupLookSpec.pinAvatarSize)
                        Text(pin.displayText).font(.subheadline).lineLimit(typeSize.isAccessibilitySize ? 3 : 1).truncationMode(.tail).frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(minHeight: GroupLookSpec.pinBarMinHeight)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(pin.label): \(pin.displayString)")
                .accessibilityIdentifier("pinbar.open")
                if count > 1 {
                    Button(GroupDetailsCopy.nextPin(index: shown, count: count)) { index = GroupRecords.nextIndex(after: shown, count: count) }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(ep ? EP.green : (scheme == .light ? Color(hex: GroupLookSpec.pinStep) : Color.accentColor))
                        .fixedSize()
                        .frame(minWidth: 44, minHeight: 44)
                        .accessibilityLabel(GroupDetailsCopy.nextPinLabel)
                        .accessibilityValue(GroupDetailsCopy.pinPosition(index: shown, count: count))
                        .accessibilityIdentifier("pinbar.next")
                }
            }
            .padding(.horizontal, ep ? 9 : GroupLookSpec.pinBarHorizontalPadding)
            .background(ep ? AnyShapeStyle(EP.tintMint) : (scheme == .light ? AnyShapeStyle(Color(hex: GroupLookSpec.pinBarFill)) : AnyShapeStyle(Material.bar)), in: RoundedRectangle(cornerRadius: ep ? 11 : 0, style: .continuous))
            .overlay(alignment: .bottom) { if scheme == .light && !ep { Rectangle().fill(Color(hex: GroupLookSpec.pinBarBorder)).frame(height: 1) } }
            .padding(.horizontal, ep ? EmeraldPearl.Geometry.sheetPadding : 0)
            .padding(.top, ep ? 12 : 0)
            .padding(.bottom, ep ? 14 : 0)
            .accessibilityIdentifier("pinbar")
            .navigationDestination(isPresented: $presented) {
                if let id = openedPinId, let context = openedContext {
                    PinnedMessageScreen(record: GroupRecords.pin(withId: id, in: pins), accepts: { context.accepts(current()) && stillShown() })
                }
            }
        }
    }
}

private struct GroupDetailsTitleView: View {
    let title: String
    let subtitle: String

    var body: some View {
        VStack(spacing: 1) {
            Text(title).font(.headline).epText(.primary, surface: .green).lineLimit(2).truncationMode(.tail)
            Text(subtitle).font(.caption).epText(.secondary, surface: .green).lineLimit(1).truncationMode(.head).accessibilityIdentifier("details.subtitle")
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

private struct DetailsNotificationsRow: View {
    let threadId: String
    let context: @MainActor () -> GroupContext
    @Environment(SessionStore.self) private var session
    @State private var notify = NotifyState()
    @State private var mute = MuteState()
    @State private var open = false

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(width: 1, height: 1).accessibilityHidden(true)
            if let setting = notify.value, NotifyOptions.available(oneToOne: false, setting: setting) {
                Button { open = true } label: {
                    LocalPushLabel { GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting)) }
                }
                .buttonStyle(.plain)
                .epRow()
                .accessibilityIdentifier("details.notifications")
                .navigationDestination(isPresented: $open) {
                    NotificationsScreen(threadId: threadId, notify: $notify, mute: $mute, context: context, reconcile: { _ in await reload() })
                }
            }
        }
        .onAppear { Task { await reload() } }
    }

    private func reload() async {
        let muteToken = mute.begin()
        let notifyToken = notify.begin()
        guard let fresh = try? await session.api.run(.messagesRead, ThreadIdInput(threadId: threadId)), !Task.isCancelled else { return }
        _ = mute.read(fresh.thread.muted, token: muteToken)
        _ = notify.read(fresh.thread.notify, token: notifyToken)
    }
}
