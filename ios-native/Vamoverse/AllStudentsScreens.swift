import SwiftUI
import VamoKit

struct AllStudentsPinRow: View {
    let pin: AllStudentsPin
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12, style: .continuous).fill(EP.green)
                    Image(systemName: "graduationcap").font(.title3).foregroundStyle(Color.white)
                }
                .frame(width: 48, height: 48)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(Broadcasts.title(players: pin.players)).chatRowTitleFont().bold().epText(.primary).lineLimit(1)
                    Text(Broadcasts.pinPreview(pin)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                }
                Spacer(minLength: 0)
            }
            .padding(.vertical, 3)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat.allStudents")
    }
}

struct AllStudentsScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var selected = Set<String>()
    @State private var seeded = false
    @State private var draft = ""
    @State private var composerFocus = 0
    @State private var recipientsOpen = false
    @State private var ask: AskSnapshot?
    @State private var solo: AskSnapshot?
    @State private var groupName = ""
    @State private var groupOpen = false
    @State private var groupTicked: Set<String>?
    @State private var pendingThread: String?
    @State private var sending = false
    @State private var sentItem: BroadcastItem?
    @State private var sentDetail: BroadcastDetail?
    @State private var editField: BroadcastItem?
    @State private var deleteAsk: DeleteSnapshot?
    @State private var groupTitles: [String: String] = [:]
    @State private var failedDetails: [String: BroadcastDetail] = [:]
    @State private var playersTitle = false

    struct Data: Sendable {
        let audience: BroadcastAudience
        let items: [BroadcastItem]
        let players: Bool
    }

    struct AskSnapshot: Identifiable, Equatable {
        let id = UUID()
        let text: String
        let to: [BroadcastRecipient]
        let audience: [BroadcastRecipient]
    }

    struct DeleteSnapshot: Identifiable, Equatable {
        let id = UUID()
        let item: BroadcastItem
        let detail: BroadcastDetail
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: Broadcasts.title(players: playersTitle), back: { dismiss() })
        }) {
            Loaded(load: load) { data, _ in
                content(data)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func load() async throws(APIError) -> Data {
        let audience: BroadcastAudience = try await session.api.run(.broadcastAudience, NoInput())
        let list: BroadcastList = try await session.api.run(.listBroadcasts, BroadcastListInput(limit: 50))
        var players = false
        if let userId = session.account?.userId, let person: PersonRole = try? await session.api.run(.getPersonRole, PlayerProfileInput(userId: userId)) {
            players = person.role == "hitter"
        }
        return Data(audience: audience, items: list.items, players: players)
    }

    private func seedSelection(_ audience: BroadcastAudience) {
        guard !seeded else { return }
        seeded = true
        selected = Set(audience.recipients.filter(\.active).map(\.userId))
    }

    @ViewBuilder
    private func content(_ data: Data) -> some View {
        let to = data.audience.recipients.filter { selected.contains($0.userId) }
        let max = data.audience.recipients.filter(\.active).count + to.filter { !$0.active }.count
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    Button { recipientsOpen = true } label: {
                        HStack(spacing: 8) {
                            Text(Broadcasts.bar(selected: to, max: max, word: Broadcasts.word(players: data.players)))
                                .font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(2)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("broadcast.recipients")
                    if data.items.isEmpty {
                        Text(BroadcastsCopy.noBroadcasts).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .frame(maxWidth: .infinity).padding(.vertical, 24)
                            .accessibilityIdentifier("broadcast.empty")
                    } else {
                        ForEach(data.items) { item in
                            if editField?.id == item.id {
                                broadcastEditor(item)
                            } else {
                                broadcastRow(item)
                            }
                        }
                    }
                }
                .padding(.horizontal).padding(.vertical, 12)
            }
            composer(to: to, audience: data.audience.recipients)
        }
        .onAppear {
            seedSelection(data.audience)
            playersTitle = data.players
        }
        .navigationDestination(isPresented: $recipientsOpen) {
            RecipientsPage(audience: data.audience.recipients, selected: $selected, max: max, word: Broadcasts.word(players: data.players))
        }
        .sheet(item: $ask, onDismiss: openPendingThread) { snapshot in
            askSheet(snapshot)
        }
        .navigationDestination(item: $sentItem) { item in
            SentPage(item: item, audience: data.audience.recipients, detail: sentDetail, retry: { Task { await retry(item) } })
        }
        .overlay {
            if let snapshot = solo {
                EPConfirmCard(
                    title: snapshot.to.first.map { BroadcastsCopy.soloTitle($0.name) } ?? BroadcastsCopy.send,
                    message: "“\(snapshot.text)”",
                    actionLabel: BroadcastsCopy.send,
                    cardId: "broadcast.solo.card",
                    goId: "broadcast.sendSolo",
                    backId: "broadcast.back",
                    onAction: { Task { await sendPrivate(snapshot) } },
                    onBack: { solo = nil },
                    actionTone: .confirm
                )
            } else if let snapshot = deleteAsk {
                EPConfirmCard(
                    title: BroadcastsCopy.deleteTitle,
                    message: Broadcasts.deleteAskLine(item: snapshot.item, deliveries: snapshot.detail.deliveries),
                    actionLabel: BroadcastsCopy.delete,
                    cardId: "broadcast.delete.card",
                    goId: "broadcast.deleteAsk",
                    backId: "broadcast.back",
                    onAction: { Task { await deleteBroadcast(snapshot.item) } },
                    onBack: { deleteAsk = nil }
                )
            }
        }
    }

    @ViewBuilder
    private func broadcastRow(_ item: BroadcastItem) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 2) {
                if item.deleted {
                    Text(BroadcastsCopy.deleted).italic().font(.subheadline).epText(.secondary)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                } else {
                    Text(item.body).font(.subheadline).foregroundStyle(Color.white)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .background(EP.green, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                }
                HStack(spacing: 4) {
                    Text(ChatMessageTime.text(item.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(SagePaint.secondaryText)
                    Text("·").font(.caption2).foregroundStyle(SagePaint.secondaryText)
                    if item.mode == "group", item.threadId != nil {
                        Button { if let threadId = item.threadId { navigator.open(.conversation(id: threadId), isProvider: true) } } label: {
                            Text(BroadcastsCopy.groupSent(groupTitles[item.id] ?? "…")).font(.caption2).underline()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("broadcast.openGroup.\(item.id)")
                    } else {
                        Button { Task { await openSent(item) } } label: {
                            Text("\(Broadcasts.sentLine(sent: item.sent, failed: item.deleted ? 0 : item.failed))\(Broadcasts.lateLine(item: item).map { " · \($0)" } ?? "") ›").font(.caption2).underline()
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("broadcast.openSent.\(item.id)")
                    }
                }
                if item.failed > 0, !item.deleted {
                    HStack(spacing: 6) {
                        Text(failedLine(item)).font(.subheadline).foregroundStyle(SagePaint.destructive)
                        Button(BroadcastsCopy.tryAgain) { Task { await retry(item) } }
                            .font(.subheadline.weight(.semibold)).foregroundStyle(SagePaint.destructive).underline()
                            .accessibilityIdentifier("broadcast.retry.\(item.id)")
                    }
                    .accessibilityIdentifier("broadcast.notSent.\(item.id)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .task(id: item.id) {
            await loadGroupTitle(item)
            await loadFailedDetail(item)
        }
        .accessibilityIdentifier("broadcast.\(item.id)")
        .contextMenu {
            if !item.deleted {
                Button(BroadcastsCopy.copy) { UIPasteboard.general.string = item.body }
                Button(BroadcastsCopy.edit) { editField = item }
                Button(BroadcastsCopy.delete, role: .destructive) { Task { await openDeleteAsk(item) } }
            } else if (item.late ?? 0) > 0 {
                Button(BroadcastsCopy.delete, role: .destructive) { Task { await openDeleteAsk(item) } }
            }
        }
    }

    private func failedLine(_ item: BroadcastItem) -> String {
        if let detail = failedDetails[item.id] {
            let bad = detail.deliveries.filter { $0.state == "failed" || $0.state == "gone" }
            return Broadcasts.notSentLine(bad.map(\.name)) ?? BroadcastsCopy.notSent
        }
        return BroadcastsCopy.notSent
    }

    @ViewBuilder
    private func broadcastEditor(_ item: BroadcastItem) -> some View {
        BroadcastEditor(item: item, onSave: { text in Task { await saveEdit(item, text: text) } }, onCancel: { editField = nil })
    }

    @ViewBuilder
    private func composer(to: [BroadcastRecipient], audience: [BroadcastRecipient]) -> some View {
        HStack(alignment: .bottom, spacing: 8) {
            MultilineField(label: "Message", placeholder: BroadcastsCopy.composerHint, text: $draft, lines: 1...5, identifier: "broadcast.composer",
                focusRequest: composerFocus,
                placeholderColor: UIColor(EP.readable),
                onSend: { openSend(to: to, audience: audience) })
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Color.clear.contentShape(Rectangle()).onTapGesture { composerFocus += 1 })
                .chatFieldLook()
            Button { openSend(to: to, audience: audience) } label: {
                Text(BroadcastsCopy.send)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.white)
                    .frame(width: 56, height: 44)
                    .background(EP.green, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            .disabled(sending)
            .accessibilityLabel("Send")
            .accessibilityIdentifier("broadcast.send")
        }
        .padding(.horizontal).padding(.vertical, 8)
        .chatComposerBarLook()
    }

    private func openSend(to: [BroadcastRecipient], audience: [BroadcastRecipient]) {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { toasts.alert = BroadcastsCopy.writeFirst; return }
        guard !to.isEmpty else { toasts.alert = BroadcastsCopy.pickSomeone; return }
        let snapshot = AskSnapshot(text: text, to: to, audience: audience)
        if to.count == 1 { solo = snapshot } else { ask = snapshot }
    }

    @ViewBuilder
    private func askSheet(_ snapshot: AskSnapshot) -> some View {
        let copy = Broadcasts.groupSendCopy(outFirstNames: snapshot.to.filter { !$0.connected }.map { Broadcasts.firstName($0.name) }, total: snapshot.to.count)
        VStack(spacing: 0) {
            HStack {
                Text(BroadcastsCopy.askTitle).font(.headline).epText(.primary).lineLimit(1)
                Spacer(minLength: 8)
                Button(BroadcastsCopy.close) { ask = nil }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                    .accessibilityIdentifier("broadcast.askClose")
            }
            .padding(.horizontal).padding(.vertical, 12)
            .background(EP.headerMint)
            Text("“\(snapshot.text)”").font(.subheadline).epText(.primary).lineLimit(3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal).padding(.top, 10)
            VStack(spacing: 10) {
                Button { Task { await sendPrivate(snapshot) } } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "message").font(.title3).foregroundStyle(EP.green).frame(width: 24)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(BroadcastsCopy.privateChats).font(.subheadline.weight(.semibold)).epText(.primary)
                            Text(BroadcastsCopy.privateSub).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(12)
                    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(sending)
                .accessibilityIdentifier("broadcast.sendPrivate")
                if copy.possible {
                    Button {
                        groupTicked = Set(Broadcasts.groupSplit(snapshot.to).connected.map(\.userId))
                        groupOpen = true
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "person.2").font(.title3).foregroundStyle(EP.green).frame(width: 24)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(BroadcastsCopy.newGroup).font(.subheadline.weight(.semibold)).epText(.primary)
                                Text(copy.sub).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(12)
                        .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(sending)
                    .accessibilityIdentifier("broadcast.sendGroup")
                } else {
                    Text(copy.sub).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal).padding(.vertical, 12)
        }
        .presentationDetents([.height(360)])
        .sheet(isPresented: $groupOpen) { groupSheet(snapshot) }
    }

    @ViewBuilder
    private func groupSheet(_ snapshot: AskSnapshot) -> some View {
        let split = Broadcasts.groupSplit(snapshot.to)
        let ticked = groupTicked ?? Set(split.connected.map(\.userId))
        NavigationStack {
            Form {
                Section {
                    Text("“\(snapshot.text)”").font(.subheadline).foregroundStyle(SagePaint.secondaryText).lineLimit(6)
                    Text(Broadcasts.groupIntro(outNames: split.out.map(\.name))).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("broadcast.groupIntro")
                }
                Section(header: SageHeader(BroadcastsCopy.nameLabel)) {
                    TextField(BroadcastsCopy.groupName, text: $groupName)
                        .accessibilityIdentifier("broadcast.groupName")
                }
                Section {
                    ForEach(split.connected) { person in
                        Button {
                            var next = groupTicked ?? Set(split.connected.map(\.userId))
                            if next.contains(person.userId) { next.remove(person.userId) } else { next.insert(person.userId) }
                            groupTicked = next
                        } label: {
                            HStack {
                                Text(person.name).font(.subheadline).epText(.primary)
                                Spacer(minLength: 8)
                                if ticked.contains(person.userId) { Image(systemName: "checkmark").foregroundStyle(EP.green) }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("broadcast.groupPerson.\(person.userId)")
                    }
                    if ticked.isEmpty {
                        Text("Choose at least one person.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("broadcast.groupEmpty")
                    }
                }
                Section {
                    Button(BroadcastsCopy.createGroupAndSend) { Task { await sendGroup(snapshot, name: groupName) } }
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(sending || ticked.isEmpty)
                        .accessibilityIdentifier("broadcast.createGroup")
                }
                .listRowSeparator(.hidden)
            }
            .navigationTitle(BroadcastsCopy.newGroup)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(BroadcastsCopy.cancel) { groupOpen = false; ask = nil } } }
        }
    }

struct SentPage: View {
    let item: BroadcastItem
    let audience: [BroadcastRecipient]
    let detail: BroadcastDetail?
    let retry: () -> Void
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: BroadcastsCopy.recipients, back: { dismiss() })
        }) {
            List {
                if let detail {
                    Text(Broadcasts.recipientsCount(selected: item.sent, max: item.sent + item.failed)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Text(item.deleted ? BroadcastsCopy.deleted : "“\(item.body)”").font(.subheadline).epText(.primary).lineLimit(8)
                    let bad = detail.deliveries.filter { $0.state == "failed" }
                    let ok = detail.deliveries.filter { $0.state == "sent" }
                    let gone = detail.deliveries.filter { $0.state == "gone" }
                    if !bad.isEmpty {
                        Section(header: SageHeader("\(BroadcastsCopy.notSentSection) · \(bad.count)")) {
                            ForEach(bad) { delivery in deliveryRow(delivery, deleted: item.deleted, link: false) }
                            Button(BroadcastsCopy.tryAgain, action: retry)
                                .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                                .accessibilityIdentifier("broadcast.retryDetail")
                                .listRowSeparator(.hidden)
                        }
                    }
                    Section(header: SageHeader("\(BroadcastsCopy.sentSection) · \(ok.count)")) {
                        ForEach(ok) { delivery in deliveryRow(delivery, deleted: item.deleted, link: true) }
                    }
                    if !gone.isEmpty {
                        Section(header: SageHeader("\(BroadcastsCopy.goneSection) · \(gone.count)")) {
                            ForEach(gone) { delivery in deliveryRow(delivery, deleted: item.deleted, link: false) }
                        }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .listStyle(.plain)
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder
    private func deliveryRow(_ delivery: BroadcastDelivery, deleted: Bool, link: Bool) -> some View {
        let person = audience.first(where: { $0.userId == delivery.userId })
        let body = HStack(spacing: 12) {
            Avatar(name: delivery.name, photoUrl: person?.photoUrl, size: 44)
            VStack(alignment: .leading, spacing: 1) {
                Text(delivery.name).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(1)
                if let kids = person.flatMap({ Broadcasts.childrenLine($0.children) }) {
                    Text(kids).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
                if let sub = Broadcasts.deliverySubtitle(current: delivery.current, deleted: deleted, state: delivery.state) {
                    Text(sub).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        if link, let threadId = delivery.threadId {
            Button { navigator.open(.conversation(id: threadId), isProvider: true) } label: { body.contentShape(Rectangle()) }
                .buttonStyle(.plain)
        } else {
            body
        }
    }
}

    private func sendPrivate(_ snapshot: AskSnapshot) async {
        guard !sending else { return }
        sending = true
        defer { sending = false }
        do throws(APIError) {
            let sets = Broadcasts.sendSets(selected: Set(snapshot.to.map(\.userId)), recipients: snapshot.audience)
            let result: BroadcastCreated = try await session.api.run(.createBroadcast, NewBroadcastInput(body: snapshot.text, mode: "private", excludedUserIds: sets.excludedUserIds, includedUserIds: sets.includedUserIds), idempotencyKey: UUID().uuidString.lowercased())
            if result.sent == snapshot.to.count { toasts.success(Broadcasts.sentToast(sent: result.sent, groupName: nil)) }
            else { toasts.success(Broadcasts.sentPartialToast(ok: result.sent, total: snapshot.to.count)) }
            draft = ""
            ask = nil
            solo = nil
            session.dataChanged()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func openPendingThread() {
        if let threadId = pendingThread {
            pendingThread = nil
            navigator.open(.conversation(id: threadId), isProvider: true)
        }
    }

    private func sendGroup(_ snapshot: AskSnapshot, name: String) async {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { toasts.alert = BroadcastsCopy.addGroupName; return }
        let ticked = groupTicked ?? Set(Broadcasts.groupSplit(snapshot.to).connected.map(\.userId))
        guard !ticked.isEmpty else { return }
        guard !sending else { return }
        sending = true
        defer { sending = false }
        do throws(APIError) {
            let sets = Broadcasts.sendSets(selected: ticked, recipients: snapshot.audience)
            let result: BroadcastCreated = try await session.api.run(.createBroadcast, NewBroadcastInput(body: snapshot.text, mode: "group", name: trimmed, excludedUserIds: sets.excludedUserIds, includedUserIds: sets.includedUserIds), idempotencyKey: UUID().uuidString.lowercased())
            draft = ""
            groupName = ""
            groupTicked = nil
            ask = nil
            groupOpen = false
            session.dataChanged()
            if result.mode == "private" {
                toasts.success(Broadcasts.sentToast(sent: result.sent, groupName: nil))
            } else if let threadId = result.threadId {
                pendingThread = threadId
            } else {
                toasts.success(Broadcasts.sentToast(sent: result.sent, groupName: trimmed))
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func openSent(_ item: BroadcastItem) async {
        sentItem = item
        sentDetail = nil
        if let detail: BroadcastDetail = try? await session.api.run(.getBroadcast, BroadcastIdInput(broadcastId: item.id)) {
            sentDetail = detail
        }
    }

    private func retry(_ item: BroadcastItem) async {
        do throws(APIError) {
            let result: BroadcastRetried = try await session.api.run(.retryBroadcast, BroadcastIdInput(broadcastId: item.id), idempotencyKey: UUID().uuidString.lowercased())
            let total = result.sent + result.failed.count + result.gone.count
            if result.failed.isEmpty, result.gone.isEmpty { toasts.success(Broadcasts.sentToast(sent: result.sent, groupName: nil)) }
            else { toasts.success(Broadcasts.sentPartialToast(ok: result.sent, total: total)) }
            session.dataChanged()
            if sentItem?.id == item.id, let detail: BroadcastDetail = try? await session.api.run(.getBroadcast, BroadcastIdInput(broadcastId: item.id)) {
                sentDetail = detail
            }
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func saveEdit(_ item: BroadcastItem, text: String) async {
        do throws(APIError) {
            let result: BroadcastChanged = try await session.api.run(.editBroadcast, EditBroadcastInput(broadcastId: item.id, body: text))
            let single = result.total == 1 ? (result.deliveries.first(where: \.updated)?.name ?? result.deliveries.first?.name) : nil
            toasts.success(Broadcasts.changedLine(changed: result.changed, total: result.total, singleName: single))
            editField = nil
            session.dataChanged()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func openDeleteAsk(_ item: BroadcastItem) async {
        if let detail: BroadcastDetail = try? await session.api.run(.getBroadcast, BroadcastIdInput(broadcastId: item.id)) {
            deleteAsk = DeleteSnapshot(item: item, detail: detail)
        } else {
            toasts.alert = BroadcastsCopy.wentWrong
        }
    }

    private func deleteBroadcast(_ item: BroadcastItem) async {
        do throws(APIError) {
            let _: BroadcastChanged = try await session.api.run(.deleteBroadcast, BroadcastIdInput(broadcastId: item.id))
            toasts.success(BroadcastsCopy.deletedToast)
            deleteAsk = nil
            session.dataChanged()
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }

    private func loadGroupTitle(_ item: BroadcastItem) async {
        guard item.mode == "group", let threadId = item.threadId, groupTitles[item.id] == nil else { return }
        if let conversation: Conversation = try? await session.api.run(.listMessages, ListMessagesInput(threadId: threadId, limit: 1)) {
            groupTitles[item.id] = conversation.thread.title
        }
    }

    private func loadFailedDetail(_ item: BroadcastItem) async {
        guard item.failed > 0, failedDetails[item.id] == nil else { return }
        if let detail: BroadcastDetail = try? await session.api.run(.getBroadcast, BroadcastIdInput(broadcastId: item.id)) {
            failedDetails[item.id] = detail
        }
    }
}

struct BroadcastEditor: View {
    let item: BroadcastItem
    let onSave: (String) -> Void
    let onCancel: () -> Void
    @State private var text: String

    init(item: BroadcastItem, onSave: @escaping (String) -> Void, onCancel: @escaping () -> Void) {
        self.item = item
        self.onSave = onSave
        self.onCancel = onCancel
        self.text = item.body
    }

    var body: some View {
        VStack(spacing: 8) {
            TextEditor(text: $text)
                .frame(minHeight: 88)
                .padding(8)
                .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.green, lineWidth: 1.5))
                .accessibilityIdentifier("broadcast.editor")
            HStack(spacing: 12) {
                Button(BroadcastsCopy.cancel, action: onCancel)
                    .buttonStyle(EPButtonStyle(role: .secondary, fillsWidth: false))
                    .accessibilityIdentifier("broadcast.editCancel")
                Button(BroadcastsCopy.save) { onSave(text) }
                    .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false))
                    .accessibilityIdentifier("broadcast.editSave")
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
    }
}

struct RecipientsPage: View {
    let audience: [BroadcastRecipient]
    @Binding var selected: Set<String>
    let max: Int
    let word: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: BroadcastsCopy.recipients, back: { dismiss() })
        }) {
            List {
                Text(Broadcasts.recipientsCount(selected: selected.count, max: max)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                let split = Broadcasts.splitAudience(audience)
                ForEach(split.active) { person in recipientRow(person) }
                if !split.former.isEmpty {
                    Section(header: SageHeader(BroadcastsCopy.formerWord(word))) {
                        ForEach(split.former) { person in recipientRow(person) }
                    }
                }
            }
            .listStyle(.plain)
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    @ViewBuilder
    private func recipientRow(_ person: BroadcastRecipient) -> some View {
        let checked = selected.contains(person.userId)
        Button {
            if checked { selected.remove(person.userId) } else { selected.insert(person.userId) }
        } label: {
            HStack(spacing: 12) {
                Avatar(name: person.name, photoUrl: person.photoUrl, size: 44)
                VStack(alignment: .leading, spacing: 1) {
                    Text(person.name).font(.subheadline.weight(.semibold)).epText(.primary).lineLimit(1)
                    if let kids = Broadcasts.childrenLine(person.children) {
                        Text(kids).font(.footnote).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                    }
                }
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
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(checked ? "picked" : "not picked")
        .accessibilityIdentifier("broadcast.recipient.\(person.userId)")
    }
}
