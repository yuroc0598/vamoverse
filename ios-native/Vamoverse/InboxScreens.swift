import SwiftUI
import UniformTypeIdentifiers
import VamoKit

struct MessagesScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var query = ""
    @State private var search: SearchState = .idle
    @State private var searchGate = ChatSearchGate()
    @State private var deleting: MessageThread?
    @State private var moreThread: MessageThread?
    @State private var pinMenu: String?
    @State private var expandedSeries = Set<String>()
    @State private var showRequests = false
    @State private var requests: RequestsModel?
    @State private var showInvitations = false
    @State private var invitations: RequestsModel?
    @State private var pendingInvitations = 0
    @State private var handoff = RequestsHandoff()
    @Environment(\.scenePhase) private var phase
    @State private var showNewMessage = false
    @State private var showNewGroup = false
    @State private var showConnectors = false
    @State private var plusOpen = false
    @FocusState private var searchFocused: Bool
    @Environment(\.colorScheme) private var scheme

    struct Data: Sendable {
        let threads: [MessageThread]
        let requests: ConnectionRequests?
        let pinned: TodoThread.Pinned?
        let pinnedIds: [String]
    }

    enum SearchState: Equatable {
        case idle
        case loading
        case done(ChatSearchResult)
        case failed
    }

    private var isProvider: Bool { session.account?.isProvider ?? false }
    private var trimmed: String { query.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        EPTabRootScreen(title: "Chat", titleSize: 24, bottomPadding: 8, controlsTopPadding: 10, trailing: { plusMenu }, controls: { searchField }) { threadList }
        .onAppear { openRequestsFromQR() }
        .onChange(of: navigator.requestsFromQR) { _, _ in openRequestsFromQR() }
        .navigationDestination(isPresented: $showRequests) {
            if let requests { RequestsListScreen(model: requests).sagePush() }
        }
        .navigationDestination(isPresented: $showInvitations) {
            if let invitations { InvitationsScreen(model: invitations, onBack: { showInvitations = false }).sagePush() }
        }
        .onChange(of: showRequests) { _, shown in
            requests?.setShown(shown)
            if !shown { handoff.markPopped(generation: handoff.pending?.generation ?? -1) }
            requests?.checkPresence(session)
        }
        .onChange(of: showInvitations) { _, shown in
            invitations?.setShown(shown)
            if !shown { handoff.markPopped(generation: handoff.pending?.generation ?? -1) }
            invitations?.checkPresence(session)
        }
        .onChange(of: navigator.selected) { _, _ in requests?.checkPresence(session) }
        .onChange(of: session.account?.userId) { _, _ in requests?.checkPresence(session) }
        .onChange(of: requests?.leavingWith) { _, pending in if let pending { leaveRequests(pending) } }
        .onChange(of: invitations?.leavingWith) { _, pending in if let pending { leaveInvitations(pending) } }
        .onChange(of: requests?.presence) { _, presence in if let presence { requestsPresenceChanged(presence) } }
        .onChange(of: invitations?.presence) { _, presence in if let presence { invitationsPresenceChanged(presence) } }
        .onDisappear {
            requests?.checkPresence(session)
            invitations?.checkPresence(session)
            if !showRequests && !showInvitations { handoff.cancel() }
        }
        .navigationDestination(isPresented: $showNewMessage) { NewMessageScreen(onBack: { showNewMessage = false }) { threadId in open(threadId, closing: $showNewMessage) }.sagePush() }
        .navigationDestination(isPresented: $showConnectors) { ConnectorPage().sagePush() }
        .navigationDestination(isPresented: $showNewGroup) {
            NewGroupScreen(scope: NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration),
                           opened: { threadId in open(threadId, closing: $showNewGroup) },
                           cancelled: { showNewGroup = false })
                .sagePush()
        }
    }

    private var searchField: some View {
        EPSearchField(title: "Search", text: $query, identifier: "chat.search", focus: $searchFocused, onSubmit: { searchFocused = false }, clearIdentifier: "chat.search.clear", clearLabel: "Clear", border: EP.hairline, height: 43)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
    }

    private var threadList: some View {
        Loaded(load: load) { data, reload in
            List {
                if let pinned = data.pinned { pinnedTodoRow(pinned) }
                if !trimmed.isEmpty {
                    searchSections
                } else {
                    threadSections(ChatList.sections(data.threads), pins: data.pinnedIds)
                }
                requestedSection(ChatList.requested(data.requests))
            }
            .listStyle(.plain)
            .listRowSeparatorTint(EP.line)
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .onAppear { openHandoff() }
            .onChange(of: data.requests?.incoming.count ?? 0, initial: true) { _, count in pendingInvitations = count }
            .task(id: trimmed) { await runSearch() }
            .onChange(of: session.dataVersion) { _, _ in if !trimmed.isEmpty { Task { await runSearch(quiet: true) } } }
            .alert(deleting.map(ChatList.deleteTitle) ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { thread in
                Button("Delete", role: .destructive) { Task { await hide(thread) } }
                Button("Back", role: .cancel) {}
            } message: { thread in
                Text(ChatList.deleteMessage(thread))
            }
            .sheet(item: $moreThread) { thread in menuSheet(thread) }
            .refreshable { await reload() }
            .task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(15))
                    guard !Task.isCancelled else { return }
                    if navigator.selected == .chat && trimmed.isEmpty && deleting == nil && moreThread == nil && phase == .active {
                        await reload()
                    }
                }
            }
        }
    }

    private var plusMenu: some View {
        EPHeaderDotButton(systemName: "plus", dot: pendingInvitations > 0, dotLabel: InvitationsCopy.pendingDot) { plusOpen = true }
        .accessibilityLabel("Add")
        .accessibilityIdentifier("chat.plus")
        .popover(isPresented: $plusOpen, attachmentAnchor: .point(.bottom), arrowEdge: .top) {
            VStack(spacing: 0) {
                ForEach(ChatPlusItem.items(connector: capabilities.enabled(.connector)), id: \.label) { item in
                    Button {
                        plusOpen = false
                        switch item {
                        case .newMessage: showNewMessage = true
                        case .newGroup: showNewGroup = true
                        case .invitations: beginInvitations()
                        case .connectAgent: showConnectors = true
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: item.systemImage).frame(width: 16)
                            Text(item.label)
                            if item == .invitations, pendingInvitations > 0 {
                                Circle().fill(SagePaint.destructive).frame(width: 9, height: 9)
                                    .accessibilityLabel(InvitationsCopy.pendingDot)
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("chat.plus.\(item.label.lowercased().replacingOccurrences(of: " ", with: "-"))")
                }
            }
            .padding(.horizontal, 16).frame(minWidth: 205)
            .presentationCompactAdaptation(.popover)
        }
    }

    private func pinnedTodoRow(_ pinned: TodoThread.Pinned) -> some View {
        ChatPinnedTodoRow(pinned: pinned) { navigator.open(AppLink.todo, isProvider: isProvider) }
            .listRowSeparator(.visible, edges: .bottom)
    }

    @ViewBuilder private func threadSections(_ sections: ChatSections, pins: [String]) -> some View {
        if sections.isEmpty {
            Text(ChatList.emptyText(searching: false)).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                .listRowSeparator(.hidden).accessibilityIdentifier("chat.empty")
        }
        if !sections.threads.isEmpty {
            Section {
                ForEach(ChatList.chatThreadRows(sections.threads)) { row in
                    switch row {
                    case .thread(let thread): threadRow(thread, pins: pins)
                    case .series(let group):
                        if expandedSeries.contains(group.offeringId) {
                            seriesRow(group, expanded: true)
                            ForEach(group.dates) { threadRow($0, pins: pins, seriesChild: true).padding(.leading, 32) }
                        } else {
                            seriesRow(group, expanded: false)
                        }
                    }
                }
            }
        }
    }

    private func seriesRow(_ group: ChatSeriesGroup, expanded: Bool) -> some View {
        Button { if expanded { expandedSeries.remove(group.offeringId) } else { expandedSeries.insert(group.offeringId) } } label: {
            HStack(alignment: .center, spacing: scheme == .light ? ChatLook.rowSpacing : 12) {
                ZStack(alignment: .topTrailing) {
                    ChatThreadThumb(thread: group.latest ?? group.dates[0])
                    if group.unread > 0 {
                        Text(group.unread > 99 ? "99+" : String(group.unread)).font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2).chatBadgeLook().offset(x: 6, y: -4)
                            .accessibilityLabel("\(group.unread) unread")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .top) {
                        Text(group.title).font(.headline).lineLimit(2)
                        Text("\(group.dates.count) dates").font(.caption2.bold()).foregroundStyle(SagePaint.secondaryText)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color(.secondarySystemBackground)).clipShape(Capsule())
                            .accessibilityLabel("\(group.dates.count) dates")
                        Spacer(minLength: 0)
                        if let at = group.latest?.lastMessageAt { ChatRowTime(at: at) }
                        Image(systemName: expanded ? "chevron.down" : "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    if let latest = group.latest {
                        Text("\(ChatList.dateLabel(latest.title)) · \(ChatList.preview(latest))").chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                    }
                }
            }
            .frame(minHeight: 44)
        }
        .accessibilityIdentifier("chat.series.\(group.offeringId)")
    }

    @ViewBuilder private func requestedSection(_ rows: [ChatList.RequestedRow]) -> some View {
        if !rows.isEmpty {
            Section(header: SageHeader(ChatList.requestedHeader)) {
                ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                    HStack(spacing: 12) {
                        Avatar(name: row.name, photoUrl: row.photoUrl, size: 44, corner: scheme == .light ? ChatLook.requestCorner : nil)
                        Text(row.name).fontWeight(.medium).lineLimit(1)
                        Spacer(minLength: 0)
                        Text(ChatList.waiting).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("chat.requested.\(row.id)")
                    .listRowSeparator(index == 0 ? .hidden : .automatic, edges: .top)
                }
            }
        }
    }

    private func threadRow(_ thread: MessageThread, showsEventDates: Bool = true, pins: [String] = [], seriesChild: Bool = false) -> some View {
        return Group {
            if pins.contains(thread.id) {
                HStack(spacing: 0) {
                    threadLink(thread, showsEventDates: showsEventDates, seriesChild: seriesChild)
                    pinHandle(thread: thread, pins: pins)
                }
                .onDrag { NSItemProvider(object: thread.id as NSString) }
                .onDrop(of: [.text], delegate: PinDropDelegate(threadId: thread.id, onDrop: { dragged, above in
                    DispatchQueue.main.async { Task { await dropPin(dragged: dragged, above: above, pins: pins) } }
                }))
            } else {
                threadLink(thread, showsEventDates: showsEventDates, seriesChild: seriesChild)
            }
        }
        .accessibilityIdentifier("chat.row.\(thread.id)")
        .chatRowIndicator()
        .chatRowMetrics()
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if let right = ChatList.rightSwipe(thread) {
                Button(right.label) { Task { await apply(right, to: thread) } }.tint(SagePaint.link).accessibilityIdentifier("chat.swipe.\(right.label.lowercased())")
            }
            if let mute = ChatList.muteRow(thread) {
                Button(mute.label) { Task { await apply(mute, to: thread) } }.tint(SagePaint.neutralAction).accessibilityIdentifier("chat.swipe.\(mute.label.lowercased())")
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button("More") { moreThread = thread }
                .tint(SagePaint.neutralAction).accessibilityIdentifier("chat.swipe.more")
        }
    }

    private func threadLink(_ thread: MessageThread, showsEventDates: Bool, seriesChild: Bool = false) -> some View {
        NavigationLink(value: AppLink.conversation(id: thread.id)) {
            HStack(alignment: .center, spacing: scheme == .light ? ChatLook.rowSpacing : 12) {
                ZStack(alignment: .topTrailing) {
                    ChatThreadThumb(thread: thread)
                    if let badge = ChatList.unreadBadge(thread) {
                        Text(badge).font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2).chatBadgeLook().offset(x: 6, y: -4)
                            .accessibilityLabel("\(thread.unread) unread")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(seriesChild ? ChatList.childRowTitle(title: thread.title, startsAt: thread.sessionStartsAt, endsAt: thread.sessionEndsAt, timeZone: thread.sessionTimezone) : thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread).epText(.primary).lineLimit(2)
                    Text(ChatList.preview(thread)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 4) {
                    if showsEventDates, let dates = thread.eventDateText { ChatRowEventDates(text: dates, spoken: thread.eventDateSpoken) } else if let at = thread.lastMessageAt { ChatRowTime(at: at) }
                    if thread.needsAction {
                        Circle().fill(Color(red: 0.85, green: 0.45, blue: 0.05)).frame(width: 9, height: 9)
                            .accessibilityLabel("Needs your answer")
                    }
                    if thread.muted { Image(systemName: "bell.slash.fill").font(.caption).foregroundStyle(ChatMutedStyle()).accessibilityLabel("Muted") }
                }
            }
            .padding(.vertical, 3)
            .frame(minHeight: 44)
        }
    }

    // Conversation pin reorder (manual pin_rank order, server-persisted per viewer).
    @ViewBuilder
    private func pinHandle(thread: MessageThread, pins: [String]) -> some View {
        Button { pinMenu = thread.id } label: {
            Image(systemName: "line.3.horizontal")
                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(ThreadPinOrderCopy.handle)
        .accessibilityIdentifier("chat.pinhandle.\(thread.id)")
        .popover(isPresented: Binding(get: { pinMenu == thread.id }, set: { if !$0 { pinMenu = nil } })) {
            pinMenuContent(thread: thread, pins: pins)
        }
    }

    private func pinMenuContent(thread: MessageThread, pins: [String]) -> some View {
        VStack(spacing: 0) {
            Button { pinMenu = nil; Task { await movePin(ThreadPinOrder.up(thread.id, in: pins), threadId: thread.id) } } label: {
                ChatMenuRowLabel(title: ThreadPinOrderCopy.moveUp, systemImage: "arrow.up")
            }
            .disabled(ThreadPinOrder.up(thread.id, in: pins) == .noop)
            .accessibilityIdentifier("chat.pinmenu.up")
            Button { pinMenu = nil; Task { await movePin(ThreadPinOrder.down(thread.id, in: pins), threadId: thread.id) } } label: {
                ChatMenuRowLabel(title: ThreadPinOrderCopy.moveDown, systemImage: "arrow.down")
            }
            .disabled(ThreadPinOrder.down(thread.id, in: pins) == .noop)
            .accessibilityIdentifier("chat.pinmenu.down")
            Button { pinMenu = nil; Task { await unpinFromList(thread.id) } } label: {
                ChatMenuRowLabel(title: ThreadPinTopCopy.unpin, systemImage: "pin.slash")
            }
            .accessibilityIdentifier("chat.pinmenu.unpin")
        }
        .padding(.horizontal, 16).frame(minWidth: 220)
        .presentationCompactAdaptation(.popover)
    }

    private func movePin(_ move: PinMove, threadId: String) async {
        switch move {
        case .noop: return
        case .above(let before): await sendPinMove(threadId: threadId, beforeThreadId: before)
        case .bottom: await sendPinMove(threadId: threadId, beforeThreadId: nil)
        }
    }

    private func sendPinMove(threadId: String, beforeThreadId: String?) async {
        guard let result: MoveThreadPinResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.messagesMoveThreadPin, MoveThreadPinInput(threadId: threadId, beforeThreadId: beforeThreadId))
        }) else { return }
        _ = result.moved
    }

    private func unpinFromList(_ threadId: String) async {
        guard let result: UnpinThreadResult = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.messagesUnpinThread, PinThreadInput(threadId: threadId))
        }) else { return }
        _ = result.pinned
        toasts.success(GroupDetailsCopy.unpinned)
    }

    private func dropPin(dragged: String, above: String, pins: [String]) async {
        await movePin(ThreadPinOrder.drop(dragged, above: above, in: pins), threadId: dragged)
    }

    private func menuSheet(_ thread: MessageThread) -> some View {        VStack(alignment: .leading, spacing: 0) {
            Text(thread.title).font(.headline).padding(.horizontal, 16).padding(.vertical, 12)
                .accessibilityIdentifier("chat.menu.title")
            ForEach(ChatList.menuRows(thread), id: \.self) { swipe in
                Button(role: swipe == .delete ? .destructive : nil) {
                    moreThread = nil
                    Task { await apply(swipe, to: thread) }
                } label: {
                    Text(swipe.label)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("chat.menu.\(swipe.label.lowercased())")
                Divider()
            }
        }
        .padding(.bottom, 12)
        .presentationDetents([.medium])
    }

    @ViewBuilder private var searchSections: some View {
        switch search {
        case .idle, .loading:
            HStack(spacing: 8) { ProgressView(); Text("Searching…").foregroundStyle(SagePaint.secondaryText) }.frame(maxWidth: .infinity).accessibilityIdentifier("chat.searching")
        case .failed:
            VStack(alignment: .leading, spacing: 6) {
                Text("Couldn’t search. Try again.").font(.subheadline.weight(.medium))
                Button("Try again") { Task { await runSearch() } }.buttonStyle(.bordered)
            }
            .accessibilityIdentifier("chat.searchFailed")
        case .done(let result):
            if result.threads.isEmpty && result.people.isEmpty {
                Text(ChatList.emptyText(searching: true)).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                    .listRowSeparator(.hidden).accessibilityIdentifier("chat.searchEmpty")
            }
            if !result.threads.isEmpty { Section { ForEach(result.threads) { threadRow($0, showsEventDates: false) } } }
            if !result.people.isEmpty {
                Section(header: SageHeader("People")) {
                    ForEach(result.people) { person in
                        Button { Task { await start(person) } } label: {
                            HStack(spacing: 12) {
                                Avatar(name: person.name, photoUrl: nil, size: 44)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(person.name).fontWeight(.medium).foregroundStyle(.primary)
                                    Text("@\(person.username)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 0)
                            }
                            .frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(person.start == nil)
                    }
                }
            }
        }
    }

    private func load() async throws(APIError) -> Data {
        let threads = try await session.api.run(.messagesThreads)
        let requests = try? await session.api.run(.connectionsRequests)
        let pinned = (try? await session.api.run(.todoThread))?.pinned
        let pinnedIds = ThreadPinOrder.pinnedIds((try? await session.api.run(.messagesThreadsPinned)) ?? [])
        return Data(threads: threads, requests: requests, pinned: pinned, pinnedIds: pinnedIds)
    }

    private func runSearch(quiet: Bool = false) async {
        guard !trimmed.isEmpty else { search = .idle; return }
        if !quiet {
            search = .loading
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
        }
        let q = String(trimmed.prefix(80))
        let token = searchGate.begin(q)
        let result: Result<ChatSearchResult, APIError>
        do throws(APIError) { result = .success(try await session.api.run(.messagesSearch, ChatSearchInput(q: q))) } catch { result = .failure(error) }
        guard !Task.isCancelled, searchGate.accepts(token, for: String(trimmed.prefix(80))) else { return }
        if case .failure(let error) = result { session.handle(error) }
        if quiet {
            if case .done(let current) = search { search = .done(ChatSearchGate.afterQuietRefresh(current: current, outcome: result)) }
            return
        }
        switch result {
        case .success(let found): search = .done(found)
        case .failure: search = .failed
        }
    }

    private func apply(_ swipe: ChatSwipe, to thread: MessageThread) async {
        switch swipe {
        case .read, .unread:
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesMarkUnread, ThreadUnreadInput(threadId: thread.id, unread: swipe == .unread)) }) != nil {
                reconcile(.unread(thread.id, swipe == .unread))
                await session.refreshUnread()
            }
        case .mute, .unmute:
            let muting = swipe == .mute
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesMute, ThreadMuteInput(threadId: thread.id, muted: muting)) }) != nil {
                toasts.success(ChatList.muteToast(muted: muting))
                reconcile(.muted(thread.id, muting))
                await session.refreshUnread()
            }
        case .delete:
            deleting = thread
        }
    }

    private func hide(_ thread: MessageThread) async {
        deleting = nil
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesHide, ThreadHideInput(threadId: thread.id)) }) != nil {
            toasts.success(ChatList.deletedToast(thread))
            reconcile(.hidden(thread.id))
            await session.refreshUnread()
        }
    }

    private func reconcile(_ change: ThreadChange) {
        if case .done(let result) = search { search = .done(ChatSearchGate.apply(result, after: change)) }
    }

    private func start(_ person: FoundPerson) async {
        guard let target = person.start else { return }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, target) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: isProvider)
        }
    }

    private func openRequestsFromQR() {
        guard navigator.selected == .chat, navigator.requestsFromQR else { return }
        navigator.requestsFromQR = false
        if !showRequests { beginRequests() }
    }

    private func beginRequests() {
        guard let userId = session.account?.userId else {
            toasts.error(APIError(code: "signed_out", message: InvitationsCopy.unavailable, status: 401))
            return
        }
        let model = RequestsModel()
        model.start(userId: userId, signInGeneration: session.signInGeneration, navigator: navigator)
        requests = model
        handoff.cancel()
        showRequests = true
    }

    private func beginInvitations() {
        guard let userId = session.account?.userId else {
            toasts.error(APIError(code: "signed_out", message: InvitationsCopy.unavailable, status: 401))
            return
        }
        let model = RequestsModel()
        model.start(userId: userId, signInGeneration: session.signInGeneration, navigator: navigator)
        invitations = model
        handoff.cancel()
        showInvitations = true
    }

    private func leaveRequests(_ pending: RequestsHandoff.Pending) {
        handoff.adopt(pending)
        handoff.requestPop(generation: pending.generation)
        showRequests = false
    }

    private func leaveInvitations(_ pending: RequestsHandoff.Pending) {
        handoff.adopt(pending)
        handoff.requestPop(generation: pending.generation)
        showInvitations = false
    }

    private func requestsPresenceChanged(_ presence: RequestsPresence) {
        switch presence {
        case .live: break
        case .popped:
            requests = nil
        case .leftChat, .signedOut:
            handoff.cancel()
            showRequests = false
            requests = nil
        }
    }

    private func invitationsPresenceChanged(_ presence: RequestsPresence) {
        switch presence {
        case .live: break
        case .popped:
            invitations = nil
        case .leftChat, .signedOut:
            handoff.cancel()
            showInvitations = false
            invitations = nil
        }
    }

    private func openHandoff() {
        guard let threadId = handoff.take(now: SessionNow(userId: session.account?.userId, signInGeneration: session.signInGeneration), chatTabSelected: navigator.selected == .chat) else { return }
        navigator.open(.conversation(id: threadId), isProvider: isProvider)
    }

    private func open(_ threadId: String, closing flag: Binding<Bool>) {
        flag.wrappedValue = false
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            navigator.open(.conversation(id: threadId), isProvider: isProvider)
        }
    }
}

@MainActor @Observable
final class RequestsModel {
    private(set) var coordinator = RequestsCoordinator()
    private(set) var leavingWith: RequestsHandoff.Pending?
    private(set) var presence: RequestsPresence = .live
    private(set) var answeredDecision: [String: RequestDecision] = [:]
    @ObservationIgnored private var ticket: RequestsFlow.Ticket?
    @ObservationIgnored private var userId: String?
    @ObservationIgnored private var signInGeneration = 0
    @ObservationIgnored private var shown = true
    @ObservationIgnored private weak var navigator: Navigator?

    var board: RequestsBoard { coordinator.board }
    var loaded: Bool { coordinator.loaded }
    var loadFailure: String? { coordinator.loadFailure }

    func start(userId: String, signInGeneration: Int, navigator: Navigator) {
        self.userId = userId
        self.signInGeneration = signInGeneration
        self.navigator = navigator
        ticket = coordinator.open(userId: userId, signInGeneration: signInGeneration)
    }

    private func now(_ session: SessionStore) -> SessionNow { SessionNow(userId: session.account?.userId, signInGeneration: session.signInGeneration) }

    func setShown(_ shown: Bool) { self.shown = shown }

    func checkPresence(_ session: SessionStore) {
        guard let userId else { return }
        let state = RequestsPresence.evaluate(ticketUserId: userId, ticketSignInGeneration: signInGeneration, now: now(session), chatTabSelected: navigator?.selected == .chat, requestsShown: shown)
        guard state != .live, Self.rank(state) > Self.rank(presence) else { return }
        coordinator.reconcile(state)
        presence = state
    }

    private static func rank(_ presence: RequestsPresence) -> Int {
        switch presence {
        case .live: 0
        case .popped: 1
        case .leftChat: 2
        case .signedOut: 3
        }
    }

    func load(_ session: SessionStore, quiet: Bool = false) async {
        checkPresence(session)
        guard let ticket, let token = coordinator.beginLoad(ticket, now: now(session)) else { return }
        let result: Result<ConnectionRequests, APIError>
        do throws(APIError) { result = .success(try await session.api.run(.connectionsRequests)) } catch { result = .failure(error) }
        checkPresence(session)
        switch result {
        case .success(let fresh):
            coordinator.loadSucceeded(token, fresh, ticket, now: now(session))
        case .failure(let error):
            let effects = coordinator.loadFailed(error, quiet: quiet, ticket, now: now(session))
            if let handled = effects.handle { session.handle(handled) }
        }
    }

    func answer(_ decision: RequestDecision, _ id: String, session: SessionStore, toasts: Toasts) {
        checkPresence(session)
        guard let ticket, coordinator.beginAnswer(id, ticket, now: now(session)) else { return }
        let api = session.api
        Task { [weak session, weak toasts] in
            let result: Result<String?, APIError>
            do throws(APIError) {
                switch decision {
                case .accept: result = .success(try await api.run(.connectionsAccept, ConnectionRequestInput(requestId: id)).threadId)
                case .decline:
                    _ = try await api.run(.connectionsDecline, ConnectionRequestInput(requestId: id))
                    result = .success(nil)
                }
            } catch { result = .failure(error) }
            guard let session, let toasts else { return }
            self.finish(decision, id, result, ticket, session, toasts)
        }
    }

    func hide(_ id: String, session: SessionStore, toasts: Toasts) {
        coordinator.hideInvitation(id)
        let api = session.api
        Task { [weak session, weak toasts] in
            do throws(APIError) {
                _ = try await api.run(.connectionsHideInvitation, ConnectionRequestInput(requestId: id))
                guard let session, let toasts else { return }
                toasts.success(InvitationsCopy.deleted)
                session.dataChanged()
                await self.load(session, quiet: true)
            } catch {
                guard let session, let toasts else { return }
                session.handle(error)
                toasts.error(error)
                await self.load(session, quiet: true)
            }
        }
    }

    private func finish(_ decision: RequestDecision, _ id: String, _ result: Result<String?, APIError>, _ ticket: RequestsFlow.Ticket, _ session: SessionStore, _ toasts: Toasts) {
        checkPresence(session)
        let user = now(session)
        let effects: RequestsEffects
        switch result {
        case .success(let threadId):
            effects = coordinator.answerSucceeded(decision, id: id, threadId: threadId, ticket, now: user)
            if effects.refreshBoard { answeredDecision[id] = decision }
        case .failure(let error):
            effects = coordinator.answerFailed(id: id, error: error, ticket, now: user)
        }
        guard effects != .none else { return }
        if let handled = effects.handle { session.handle(handled) }
        switch effects.toast {
        case .success(let text)?: toasts.success(text)
        case .gone?: toasts.error(APIError(code: "not_found", message: RequestsCopy.gone, status: 404))
        case .failure(let error)?: toasts.error(error)
        case nil: break
        }
        if effects.dataChanged { session.dataChanged() }
        if effects.leave { leavingWith = coordinator.claimHandoff(generation: ticket.generation) }
        if effects.refreshBoard { Task { await self.load(session, quiet: true) } }
    }
}

struct ChatRequestActionStyle: ButtonStyle {
    let primary: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let light = scheme == .light
        let accent: Color = light ? EP.green : Color.accentColor
        let fill: Color = light ? EP.green : Color.primary
        let label: Color = primary ? (light ? Color.white : Color(.systemBackground)) : accent
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(label)
            .padding(.horizontal, 10)
            .frame(minHeight: EmeraldPearl.Geometry.buttonHeight)
            .background(primary ? fill : Color.clear, in: RoundedRectangle(cornerRadius: 10))
            .overlay {
                if !primary { RoundedRectangle(cornerRadius: 10).strokeBorder(accent, lineWidth: 1.5) }
            }
            .opacity(configuration.isPressed ? 0.7 : (enabled ? 1 : 0.5))
            .contentShape(Rectangle())
    }
}

struct RequestsListScreen: View {
    let model: RequestsModel
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.colorScheme) private var scheme
    @State private var selected: String?

    var body: some View {
        Group {
            if !model.loaded {
                if let failure = model.loadFailure {
                    ContentUnavailableView {
                        Label("Something went wrong", systemImage: "exclamationmark.triangle")
                    } description: {
                        Text(failure)
                    } actions: {
                        Button("Try again") { Task { await model.load(session) } }.buttonStyle(.borderedProminent)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                list
            }
        }
        .navigationTitle("Requests")
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(item: $selected) { id in RequestDetailScreen(model: model, requestId: id).sagePush() }
        .onChange(of: model.board.incoming.map(\.requestId)) { _, ids in
            if let id = selected, !ids.contains(id), !model.board.wasAnsweredHere(id) { selected = nil }
        }
        .task { await model.load(session) }
        .onDisappear { model.checkPresence(session) }
    }

    private var list: some View {
        List {
            if model.board.incoming.isEmpty {
                Text(RequestsCopy.empty).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                    .listRowSeparator(.hidden).accessibilityIdentifier("requests.empty")
            }
            ForEach(model.board.incoming) { request in
                HStack(alignment: .center, spacing: 12) {
                    Button { selected = request.requestId } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 31, corner: nil)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(request.person.name).fontWeight(.medium).foregroundStyle(.primary)
                                if let note = request.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(SagePaint.secondaryText).lineLimit(2) }
                                else { Text(RequestsList.detail(request.person)).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("requests.row.\(request.requestId)")
                    actionButtons(request.requestId)
                }
                .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .refreshable { await model.load(session, quiet: true) }
    }

    private func actionButtons(_ id: String) -> some View {
        let busy = model.board.isBusy(id)
        return HStack(spacing: 8) {
            Button(RequestsCopy.accept) { model.answer(.accept, id, session: session, toasts: toasts) }
                .buttonStyle(ChatRequestActionStyle(primary: true)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("requests.accept.\(id)")
            Button(RequestsCopy.decline) { model.answer(.decline, id, session: session, toasts: toasts) }
                .buttonStyle(ChatRequestActionStyle(primary: false)).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("requests.decline.\(id)")
        }
        .controlSize(.small)
    }
}

struct RequestDetailScreen: View {
    let model: RequestsModel
    let requestId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if let request = model.board.displayRequest(requestId) {
                    HStack(spacing: 14) {
                        Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 64)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(request.person.name).font(.title3.bold())
                            Text(RequestsList.detail(request.person)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    if let note = request.note, !note.isEmpty {
                        Text(note).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(SagePaint.quietFill, in: RoundedRectangle(cornerRadius: 14)).accessibilityIdentifier("request.note")
                    }
                    let busy = model.board.isBusy(requestId) || model.board.wasAnsweredHere(requestId)
                    HStack(spacing: 12) {
                        Button { model.answer(.accept, requestId, session: session, toasts: toasts) } label: { Text(RequestsCopy.accept).frame(maxWidth: .infinity) }
                            .chatRequestButton(primary: true).disabled(busy).accessibilityIdentifier("request.accept")
                        Button { model.answer(.decline, requestId, session: session, toasts: toasts) } label: { Text(RequestsCopy.decline).frame(maxWidth: .infinity) }
                            .chatRequestButton(primary: false).disabled(busy).accessibilityIdentifier("request.decline")
                    }
                    .controlSize(.large)
                } else {
                    Text(RequestsCopy.gone).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.top, 40).accessibilityIdentifier("request.gone")
                }
            }
            .padding()
        }
        .navigationBarTitleDisplayMode(.inline)
        .onDisappear { model.checkPresence(session) }
        .onChange(of: model.answeredDecision[requestId]) { _, decision in if decision == .decline { dismiss() } }
        .onChange(of: model.board.displayRequest(requestId) == nil) { _, gone in if gone { dismiss() } }
    }
}

struct NewMessageScreen: View {
    var onBack: (() -> Void)? = nil
    let opened: (String) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var query = ""

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "New message", back: { if let onBack { onBack() } else { navigator.pop() } })
        }) {
            Group {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.messagesContacts) }) { contacts, reload in
            let students = Set(contacts.students.map(\.username))
            let rows = NewMessage.entries(contacts).filter { contact in
                let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
                return q.isEmpty || contact.label.localizedCaseInsensitiveContains(q) || contact.username.localizedCaseInsensitiveContains(q)
            }.sorted { students.contains($0.username) && !students.contains($1.username) }
            List {
                HStack(spacing: 8) {
                    TextField(PlayerPickerModel.searchPlaceholder, text: $query)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }
                    .padding(.horizontal, 12)
                    .frame(height: 44)
                    .background(Color.white)
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.sage, lineWidth: 1))
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("newmessage.search")
                if rows.isEmpty {
                    Text(NewMessage.emptyText).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                        .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.empty")
                }
                ForEach(rows) { contact in
                    Button { Task { await start(contact) } } label: {
                        HStack(spacing: 12) {
                            ZStack {
                                Circle().fill(EP.tintMint)
                                Text(ChatList.initials(contact.label)).font(.system(size: 36 * 0.36, weight: .semibold)).foregroundStyle(EP.ink)
                            }
                            .frame(width: 36, height: 36)
                            .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 0) {
                                    Text(contact.label).fontWeight(.medium).foregroundStyle(.primary).lineLimit(2)
                                    if students.contains(contact.username) {
                                        Text(PlayerPickerModel.studentTag)
                                            .font(.system(size: 11.5, weight: .bold))
                                            .foregroundStyle(EP.green)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 1)
                                            .background(EP.tintMint, in: Capsule())
                                            .padding(.leading, 6)
                                    }
                                }
                                Text(PlayerPickerModel.personSubtitle(area: contact.area, ntrp: contact.ntrp, roleLabel: contact.roleLabel) ?? "@\(contact.username)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 56).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 16))
                    .listRowSeparator(.hidden)
                    .overlay(alignment: .bottom) {
                        Rectangle().fill(EP.line).frame(height: 1).frame(maxWidth: .infinity)
                    }
                    .accessibilityIdentifier("newmessage.row.\(contact.username)")
                }
            }
            .listStyle(.plain)
            .listRowSeparatorTint(EP.line)
            .refreshable { await reload() }
        }
            }
            .toolbar(.hidden, for: .navigationBar)
        }
    }

    private func start(_ contact: ChatContact) async {
        guard let target = contact.start else { return }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, target) }) {
            opened(started.threadId)
        }
    }
}

struct ChatAvatar: View {
    let thread: MessageThread
    var size: CGFloat = 44
    var corner: CGFloat? = nil

    var body: some View {
        if ChatList.usesGeneratedAvatar(thread) {
            ZStack {
                Circle().fill(EP.tintMint)
                Text(ChatList.initials(thread.title)).font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(EP.ink)
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
        } else {
            Avatar(name: thread.title, photoUrl: thread.photoUrl, size: size, corner: corner)
        }
    }
}

private struct AliasCard: Identifiable, Equatable {
    let messageId: String
    let name: String
    let context: GroupContext
    var id: String { messageId }
}

struct AliasCardSheet: View {
    let name: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 12) {
                Avatar(name: name, photoUrl: nil, size: 72)
                Text(name).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            }
            .padding()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .sagePush()
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.accessibilityIdentifier("conversation.aliasCard.done") } }
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.height(260), .medium])
    }
}

struct FilledUpInfo: Sendable, Equatable {
    let position: Int?
    let count: Int
    let refunded: Bool
}

struct FilledUpSheet: View {
    let info: FilledUpInfo
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("This lesson just filled up").font(.headline).lineLimit(2)
            if info.count > 1 {
                Text("\(info.count) lessons filled before your accept landed. You’re on the waitlist for each.").font(.footnote).foregroundStyle(EP.readable)
            } else if let position = info.position, position > 0 {
                Text("You’re #\(position) in line.").font(.footnote).foregroundStyle(EP.readable)
            } else {
                Text("You’re on the waitlist.").font(.footnote).foregroundStyle(EP.readable)
            }
            if info.refunded {
                Text("Your payment was refunded in full automatically — no need to contact support.").font(.footnote).foregroundStyle(EP.readable)
            }
            Button { dismiss() } label: {
                Text("Join the waitlist")
                    .font(.subheadline.weight(.semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Color.white)
            .background(EP.green, in: RoundedRectangle(cornerRadius: 10))
            .accessibilityIdentifier("filled.join")
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 20)
        .presentationDetents([.medium])
    }
}

private struct UpdateAnswerButtons: View {
    let kind: String?
    let bookingId: String?
    let first: UpdateAction?
    let second: UpdateAction?
    let firstId: String
    let secondId: String
    let tall: Bool
    let canAct: Bool
    let card: Bool
    let inviteState: String?
    let isOwnInvite: Bool
    let cancelFirstName: String?
    let accent: Color?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var answering = false
    @State private var checkoutPage: HostedPage?
    @State private var declining = false
    @State private var confirmingCancel = false
    @State private var confirmingChangeDecline = false
    @State private var changeDeclineMessage: String? = nil
    @State private var cancelName: String? = nil
    @State private var filledInfo: FilledUpInfo? = nil
    @State private var filledShown = false

    init(kind: String?, bookingId: String?, first: UpdateAction?, second: UpdateAction?, firstId: String, secondId: String, tall: Bool, canAct: Bool = true, card: Bool = false, inviteState: String? = nil, isOwnInvite: Bool = false, cancelFirstName: String? = nil, accent: Color? = nil) {
        self.kind = kind
        self.bookingId = bookingId
        self.first = first
        self.second = second
        self.firstId = firstId
        self.secondId = secondId
        self.tall = tall
        self.canAct = canAct
        self.card = card
        self.inviteState = inviteState
        self.isOwnInvite = isOwnInvite
        self.cancelFirstName = cancelFirstName
        self.accent = accent
    }

    private var inviteWaiting: Bool { kind == ChatRowCopy.inviteKind && (inviteState == nil || inviteState == "waiting") }
    private var inviteCancelled: Bool { kind == ChatRowCopy.inviteKind && inviteState == "cancelled" }
    private var inviteExpired: Bool { kind == ChatRowCopy.inviteKind && inviteState == "expired" }

    static func slotShown(kind: String?, bookingId: String?, action: UpdateAction?, second: Bool) -> Bool {
        guard let kind, bookingId != nil, let action, action.path == nil else { return false }
        switch (kind, second) {
        case (ChatRowCopy.paymentSentKind, _), (ChatRowCopy.bookingMovedKind, _): return true
        case (ChatRowCopy.inviteKind, true): return true
        default: return false
        }
    }

    static func acceptShown(kind: String?, bookingId: String?, second: UpdateAction?) -> Bool {
        kind == ChatRowCopy.inviteKind && bookingId != nil && second?.path == nil
    }

    static func answersShown(kind: String?, bookingId: String?, first: UpdateAction?, second: UpdateAction?, canAct: Bool) -> Bool {
        guard canAct else { return false }
        return slotShown(kind: kind, bookingId: bookingId, action: first, second: false)
            || acceptShown(kind: kind, bookingId: bookingId, second: second)
            || slotShown(kind: kind, bookingId: bookingId, action: second, second: true)
    }

    private func canAnswer(second: Bool) -> Bool {
        Self.slotShown(kind: kind, bookingId: bookingId, action: second ? self.second : first, second: second)
    }

    private var showsAccept: Bool {
        Self.acceptShown(kind: kind, bookingId: bookingId, second: second) && (kind != ChatRowCopy.inviteKind || inviteWaiting)
    }

    private var answerFirst: Bool {
        canAnswer(second: false) && (kind != ChatRowCopy.inviteKind || (inviteWaiting && !isOwnInvite))
    }

    private var answerSecond: Bool {
        canAnswer(second: true) && (kind != ChatRowCopy.inviteKind || (inviteWaiting && !isOwnInvite))
    }

    private func runAnswer(second: Bool) async {
        guard let kind, let bookingId else { return }
        answering = true
        defer { answering = false }
        let result: UpdateAnswerResult?
        switch (kind, second) {
        case (ChatRowCopy.paymentSentKind, false):
            result = await perform(session, toasts, refresh: true) { () async throws(APIError) in
                try await session.api.run(.bookingsMarkPaid, UpdateAnswerInput(bookingId: bookingId)) }
        case (ChatRowCopy.paymentSentKind, true):
            result = await perform(session, toasts, refresh: true) { () async throws(APIError) in
                try await session.api.run(.moneyRemind, UpdateAnswerInput(bookingId: bookingId)) }
        case (ChatRowCopy.bookingMovedKind, false):
            if await perform(session, toasts, refresh: true, { () async throws(APIError) -> AcceptChangeResult in
                try await session.api.run(.bookingsAcceptChange, ChangeAnswerInput(bookingId: bookingId))
            }) != nil { toasts.success(BookingChangeCopy.acceptedToast) }
            return
        case (ChatRowCopy.bookingMovedKind, true):
            await prepareChangeDecline()
            return
        case (ChatRowCopy.inviteKind, true):
            declining = true
            result = nil
        default: result = nil
        }
        if let result { toasts.success(result.message ?? "Done.") }
    }

    private func runAccept(bookingId: String) async {
        answering = true
        defer { answering = false }
        do throws(APIError) {
            let accepted = try await session.api.run(.bookingsAcceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))
            session.dataChanged()
            if let url = accepted.checkoutUrl {
                checkoutPage = HostedPage(url: url)
            } else {
                toasts.success("Done.")
            }
        } catch {
            if error.reason == "session_full" {
                await showFilled(bookingId: bookingId, position: error.detailNumber("waitlistPosition"))
                return
            }
            session.handle(error)
            if error.reason == "method_required" {
                navigator.open(.booking(id: bookingId, token: nil), isProvider: session.account?.isProvider ?? false)
            } else {
                toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
            }
        }
    }

    private func showFilled(bookingId: String, position: Int?) async {
        let detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        let refunded = detail?.booking.paymentStatus == "refunded"
        session.dataChanged()
        filledInfo = FilledUpInfo(position: position, count: 0, refunded: refunded)
        filledShown = true
    }

    private func runDecline(bookingId: String) async {
        declining = false
        answering = true
        defer { answering = false }
        let result: Ignored? = await perform(session, toasts, refresh: true) { () async throws(APIError) in
            try await session.api.run(.bookingsDeclineInvite, BookingInput(bookingId: bookingId)) }
        if result != nil { toasts.success("You declined.") }
    }

    private func prepareChangeDecline() async {
        guard let bookingId else { return }
        if let detail: BookingDetail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId)) {
            let s = detail.session
            let when = VamoFormat.sessionRange(start: s.startsAt, end: s.endsAt, timeZone: s.timezone)
            let court = [s.locationName, s.locationAddress].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")
            let child = detail.playerName.split(separator: " ").first.map(String.init)
            changeDeclineMessage = BookingChangeCopy.declineDetail(child: child, when: when, court: court.isEmpty ? nil : court, previously: detail.rescheduledFrom, coach: BookingReschedule.coachFirst(s.providerName), kind: s.kind)
        } else {
            changeDeclineMessage = nil
        }
        confirmingChangeDecline = true
    }

    private func runDeclineChange() async {
        guard let bookingId else { return }
        confirmingChangeDecline = false
        answering = true
        defer { answering = false }
        if let result: DeclineChangeResult = await perform(session, toasts, refresh: true, { () async throws(APIError) in
            try await session.api.run(.bookingsDeclineChange, ChangeAnswerInput(bookingId: bookingId))
        }) { toasts.success(result.message ?? "Done.") }
    }

    private func slotInviteOpen(second: Bool) -> Bool {
        guard kind == ChatRowCopy.inviteKind else { return true }
        return inviteWaiting && !isOwnInvite
    }

    @ViewBuilder
    private func slot(_ action: UpdateAction?, second: Bool, id: String) -> some View {
        if let action, action.path == nil, canAnswer(second: second), slotInviteOpen(second: second) {
            Button(action.label) { Task { await runAnswer(second: second) } }
                .font(.footnote.weight(.semibold))
                .frame(minHeight: tall ? 44 : nil)
                .disabled(answering)
                .accessibilityIdentifier(id)
        }
    }

    @ViewBuilder
    private func pill(_ label: String, primary: Bool, id: String, run: @escaping () async -> Void) -> some View {
        Button { Task { await run() } } label: {
            Text(label)
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, minHeight: 44)
        .background(primary ? (accent ?? EP.green) : EP.white, in: RoundedRectangle(cornerRadius: 18))
        .overlay {
            if !primary { RoundedRectangle(cornerRadius: 18).stroke(EP.green, lineWidth: 1) }
        }
        .contentShape(RoundedRectangle(cornerRadius: 18))
        .foregroundStyle(primary ? EP.white : EP.green)
        .disabled(answering)
        .accessibilityIdentifier(id)
    }

    var body: some View {
        Group {
            if card {
                if isOwnInvite, inviteWaiting, let bookingId {
                    VStack(spacing: 8) {
                        Text("Waiting for a response").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        cancelPill(bookingId: bookingId)
                    }
                } else {
                    HStack(spacing: 12) {
                        if canAct, showsAccept, let bookingId {
                            pill("Accept", primary: true, id: firstId + ".accept") { await runAccept(bookingId: bookingId) }
                                .checkoutSession($checkoutPage) { _ in }
                        }
                        if canAct, let first, first.path == nil, answerFirst {
                            pill(first.label, primary: !showsAccept, id: firstId) { await runAnswer(second: false) }
                        }
                        if canAct, let second, second.path == nil, answerSecond {
                            pill(second.label, primary: !showsAccept && !(first?.path == nil && answerFirst), id: secondId) { await runAnswer(second: true) }
                        }
                    }
                }
                if inviteCancelled {
                    Text("Invite cancelled").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier(firstId + ".cancelled")
                }
                if inviteExpired {
                    Text("Invite expired").font(.footnote).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier(firstId + ".expired")
                }
            } else {
                if canAct { slot(first, second: false, id: firstId) }
                if canAct, showsAccept, let bookingId {
                    Button("Accept") { Task { await runAccept(bookingId: bookingId) } }
                        .font(.footnote.weight(.semibold))
                        .frame(minHeight: tall ? 44 : nil)
                        .disabled(answering)
                        .accessibilityIdentifier(firstId + ".accept")
                        .checkoutSession($checkoutPage) { _ in }
                }
                if canAct { slot(second, second: true, id: secondId) }
            }
        }
        .sheet(isPresented: $filledShown) {
            if let info = filledInfo {
                FilledUpSheet(info: info)
            }
        }
        .confirmationDialog("Decline this invite?", isPresented: $declining, titleVisibility: .visible) {
            Button("Decline") { if let bookingId { Task { await runDecline(bookingId: bookingId) } } }
            Button("Back", role: .cancel) { declining = false }
        }
        .confirmationDialog(cancelTitle, isPresented: $confirmingCancel, titleVisibility: .visible) {
            Button("Cancel invite", role: .destructive) { if let bookingId { Task { await runCancel(bookingId: bookingId) } } }
            Button("Keep", role: .cancel) { confirmingCancel = false }
        } message: {
            Text(cancelMessage)
        }
        .confirmationDialog(BookingChangeCopy.declineTitle, isPresented: $confirmingChangeDecline, titleVisibility: .visible) {
            Button(BookingChangeCopy.decline, role: .destructive) { Task { await runDeclineChange() } }
            Button(BookingChangeCopy.back, role: .cancel) { confirmingChangeDecline = false }
        } message: {
            Text(changeDeclineMessage ?? BookingChangeCopy.declineMessage)
        }
    }

    private var cancelResolvedName: String? {
        if let name = cancelName, !name.isEmpty { return name }
        return cancelFirstName
    }

    private var cancelTitle: String {
        if let first = cancelResolvedName, !first.isEmpty { return "Cancel the invite to \(first)?" }
        return "Cancel this invite?"
    }

    private var cancelMessage: String {
        if let first = cancelResolvedName, !first.isEmpty { return "\(first) hasn't accepted, so nothing was paid. \(first) is told." }
        return "They haven't accepted, so nothing was paid. They are told."
    }

    private func prepareCancel(bookingId: String) async {
        let detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        let full = detail?.booking.playerName ?? ""
        let first = full.split(separator: " ").first.map(String.init) ?? ""
        cancelName = first.isEmpty ? nil : first
        confirmingCancel = true
    }

    @ViewBuilder
    private func cancelPill(bookingId: String) -> some View {
        Button { Task { await prepareCancel(bookingId: bookingId) } } label: {
            Text("Cancel invite")
                .font(.subheadline.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 36)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: .infinity, minHeight: 44)
        .contentShape(Rectangle())
        .foregroundStyle(EP.red)
        .disabled(answering)
        .accessibilityIdentifier(firstId + ".cancel")
    }

    private func runCancel(bookingId: String) async {
        confirmingCancel = false
        answering = true
        defer { answering = false }
        let result: BookingCancelled? = await perform(session, toasts, refresh: true) { () async throws(APIError) in
            try await session.api.run(.bookingsCancel, CancelBookingInput(bookingId: bookingId)) }
        if result != nil { toasts.success("Invite cancelled.") }
    }
}

private struct InviteLessonBlock: View {
    let bookingId: String
    let cancelled: Bool
    @Environment(SessionStore.self) private var session
    @State private var detail: BookingDetail?

    private var whenLine: String? {
        guard let detail else { return nil }
        let day = VamoFormat.date(detail.session.startsAt, timeZone: detail.session.timezone)
        let start = CalendarAgenda.clock(detail.session.startsAt, zone: detail.session.timezone)
        let end = CalendarAgenda.clock(detail.session.endsAt, zone: detail.session.timezone)
        return "\(day) \u{00B7} \(start)\u{2013}\(end)"
    }

    var body: some View {
        VStack(spacing: 0) {
            if let detail {
                VStack(alignment: .leading, spacing: 2) {
                Text(detail.session.title)
                    .font(.system(size: 15).weight(.semibold))
                    .foregroundStyle(cancelled ? SagePaint.secondaryText : EP.ink)
                    .strikethrough(cancelled)
                if let when = whenLine { Text(when).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                if let place = detail.session.locationName, !place.isEmpty { Text(place).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                Text(VamoFormat.money(detail.booking.priceCents)).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 10))
            .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(EP.syslineBorder, lineWidth: 1) }
                .accessibilityIdentifier("conversation.invite.block.\(bookingId)")
            }
        }
        .task { await load() }
    }

    private func load() async {
        guard detail == nil else { return }
        detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
    }
}

private enum InviteBubbleDetail: Equatable {
    case booking(id: String)
    case event(id: String)
}

private func inviteBubbleDetail(_ message: ChatMessage) -> InviteBubbleDetail? {
    if let bookingId = message.updateBookingId, !bookingId.isEmpty { return .booking(id: bookingId) }
    for action in [message.updateAction, message.secondAction].compactMap({ $0 }) {
        if let path = action.path, path.hasPrefix("/events/") {
            let id = String(path.dropFirst("/events/".count).split(separator: "?").first ?? "")
            if !id.isEmpty { return .event(id: id) }
        }
    }
    return nil
}

private func inviteKindChip(inviteKind: String?, detailKind: String?) -> (label: String, fill: Color, ink: Color)? {
    let resolved: String
    if let detailKind {
        switch detailKind {
        case "private", "semi_private", "lesson": resolved = "private"
        case "group", "group_lesson", "clinic": resolved = "group"
        case "hitting": resolved = "hitting"
        case "camp": resolved = "camp"
        case "tournament", "event", "match": resolved = "tournament"
        default:
            guard let inviteKind, ["private", "group", "hitting", "camp", "tournament"].contains(inviteKind) else { return nil }
            resolved = inviteKind
        }
    } else {
        guard let inviteKind, ["private", "group", "hitting", "camp", "tournament"].contains(inviteKind) else { return nil }
        resolved = inviteKind
    }
    let label: String
    switch resolved {
    case "private": label = "Private"
    case "group": label = "Group"
    case "hitting": label = "Paid hitting"
    case "camp": label = "Camp"
    default: label = "Tournament"
    }
    guard let pair = KindStyle.typeFillInk(resolved) else { return nil }
    return (label, pair.fill, pair.ink)
}

private func isAnswerable(_ m: ChatMessage) -> Bool {
    let labels = ["Got it", "Remind", "Accept", "Decline", "OK", "Can't make it"]
    func answer(_ a: UpdateAction?) -> Bool { a.map { $0.path == nil && labels.contains($0.label) } ?? false }
    return !ChatRowCopy.hidesStaleAction(kind: m.updateKind) && (answer(m.updateAction) || answer(m.secondAction))
}

struct SyslinePressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        if configuration.isPressed {
            configuration.label.background(EP.syslinePressed, in: RoundedRectangle(cornerRadius: 12))
        } else {
            configuration.label
        }
    }
}

private func viewerLine(_ message: ChatMessage, viewerId: String?) -> String {
    ViewerName.text(message.body, spans: message.personSpans, viewerId: viewerId)
}

private func inviteFirstName(_ message: ChatMessage, viewerId: String?) -> String? {
    let name = message.personSpans.first(where: { $0.userId != viewerId })?.name ?? ""
    let first = name.split(separator: " ").first.map(String.init) ?? ""
    return first.isEmpty ? nil : first
}

private func cueWords(_ label: String) -> String {
    label.replacingOccurrences(of: " ", with: "\u{a0}") + "\u{a0}›"
}

private func dateChip(_ day: String) -> some View {
    Text(UpdateRuns.chipLabel(day: day, calendar: ChatMessageTime.calendar(), today: ChatMessageTime.civilDay(Date(), calendar: ChatMessageTime.calendar())))
        .font(.caption2.weight(.semibold)).foregroundStyle(ChatMutedStyle())
        .frame(maxWidth: .infinity).padding(.top, 16)
        .accessibilityIdentifier("conversation.dateChip")
}

@ViewBuilder
private func updateTimeNote(_ message: ChatMessage) -> some View {
    let note = (message.updateKind == ChatRowCopy.paymentSentKind || message.updateKind == ChatRowCopy.paymentReceivedKind) ? "Only you can see this" : nil
    let meta = [ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar()), note].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    if !meta.isEmpty {
        Text(meta).font(.caption2).foregroundStyle(ChatMutedStyle())
    }
}

private func contactPageLink(_ contact: SharedContact, isProvider: Bool) -> AppLink? {
    guard contact.viewHref != nil else { return nil }
    if let slug = contact.slug { return .provider(slug: slug) }
    guard isProvider, let playerId = contact.playerId else { return nil }
    return .student(id: playerId)
}

struct ConversationScreen: View {
    let threadId: String
    var anchorMessageId: String? = nil
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @Environment(\.colorScheme) private var scheme
    @State private var conversation: Conversation?
    @State private var failed: APIError?
    @State private var muteState = MuteState()
    @State private var notifyState = NotifyState()
    @State private var readGate = LatestReadGate()
    @State private var menuOpen = false
    @State private var showSettings = false
    @State private var showDetails = false
    @State private var showSearch = false
    @State private var showInvite = false
    @State private var inviteBook: InviteTargets.Player?
    @State private var invitePlayerId: String?
    @State private var inviteGroupIds: [String]?
    @State private var invitePickedNames: [String]?
    @State private var sentQueue: [InviteSent] = []
    @State private var inviteAddressee: String?
    @State private var sentInvite: InviteSent?
    @State private var inviteSettings: ProviderSettings?
    @State private var pins: GroupRecordPage<PinRecord>?
    @State private var pinsFor: GroupContext?
    @State private var canPin = false
    @State private var pinIndex = 0
    @State private var removingDate: ThreadDate?
    @State private var openRuns: Set<String> = []
    @State private var loadedContext: GroupContext?
    @State private var jumpedAnchor = false
    @State private var readSucceeded = true
    @State private var aliasCard: AliasCard?
    @State private var threadEvents: ThreadEvents?
    @State private var returnFocus: String?
    @AccessibilityFocusState private var focusedAvatar: String?
    @ScaledMetric(relativeTo: .body) private var avatarSize: CGFloat = 32

    var body: some View { chatBody.chatScreen() }

    private var chatBody: some View {
        let visible = ChatRead.visible(loaded: loadedContext, current: currentContext())
        return Group {
            if let conversation, visible, GroupChat.isGroup(conversation.thread) {
                groupPage(conversation)
            } else if let conversation, visible {
                VStack(spacing: 0) {
                    if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {
                        PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })
                    }
                    threadDatesSection()
                    ScrollViewReader { proxy in
                        ScrollView {
                            LazyVStack(spacing: 8) {
                                if conversation.messages.isEmpty { Text("Say hello 👋").foregroundStyle(SagePaint.secondaryText).padding(.top, 40) }
                                if DirectChat.isOneToOne(conversation.thread) {
                                    directRowsView(conversation, threadKind: conversation.thread.kind)
                                } else {
                                    groupRowsView(conversation, threadKind: conversation.thread.kind)
                                }
                                Color.clear.frame(height: 1).id("bottom")
                            }
                            .padding()
                        }
                        .chatThreadBackground()
                        .dismissKeyboardOnTapOutside()
                        .onAppear { settle(proxy) }
                        .onReceive(NotificationCenter.default.publisher(for: .vvRevealLatest)) { note in
                            guard (note.object as? String) == threadId else { return }
                            revealBottom(proxy)
                        }
                        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                        .onChange(of: conversation.messages.count) { _, _ in settle(proxy) }
                    }
                    switch DirectChat.footer(conversation.thread) {
                    case .composer:
                        MessageComposer(threadId: threadId, group: GroupChat.isGroup(conversation.thread), liveContext: { currentContext() }, sent: { await refresh() }, canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(conversation.thread).isEmpty, people: conversation.thread.people, onInvitePlayers: { inviteTrayPlayers($0) }).equatable()
                    case .restricted(let text):
                        if DirectChat.isOneToOne(conversation.thread) && conversation.thread.iBlocked != true && conversation.thread.pairBlocked != true {
                            VStack(spacing: 6) {
                                Text(text)
                                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                    .multilineTextAlignment(.center)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .padding(.horizontal).padding(.vertical, 8)
                                    .background(.bar)
                                    .accessibilityIdentifier("conversation.restricted")
                                TextField("Message", text: .constant(""))
                                    .font(.system(size: 15))
                                    .foregroundStyle(Color(.systemGray2))
                                    .padding(.horizontal, 14)
                                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                    .background(Color(.systemGray5), in: RoundedRectangle(cornerRadius: 22))
                                    .padding(.horizontal).padding(.bottom, 8)
                                    .disabled(true)
                                    .accessibilityIdentifier("conversation.reportedMessage")
                            }
                        } else {
                            Text(text)
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .padding(.horizontal).padding(.vertical, 8)
                                .background(.bar)
                                .accessibilityIdentifier("conversation.restricted")
                        }
                    }
                }
                .navigationTitle(DirectChat.isOneToOne(conversation.thread) ? "" : (GroupChat.header(conversation.thread)?.title ?? conversation.thread.displayTitle))
                .toolbar {
                    #if compiler(>=6.2)
                    if #available(iOS 26.0, *), scheme == .light {
                        ToolbarItem(placement: .topBarLeading) { leadingCluster(thread: conversation.thread) }
                            .sharedBackgroundVisibility(.hidden)
                    } else {
                        ToolbarItem(placement: .topBarLeading) { leadingCluster(thread: conversation.thread) }
                    }
                    #else
                    ToolbarItem(placement: .topBarLeading) { leadingCluster(thread: conversation.thread) }
                    #endif
                    if let header = GroupChat.header(conversation.thread) {
                        ToolbarItem(placement: .principal) { GroupTitleView(header: header) }
                        ToolbarItem(placement: .topBarTrailing) {
                            if GroupChat.hasMuteRow(conversation.thread, membership: nil, muted: muteState.value) {
                                Button { menuOpen = true } label: { Image(systemName: "ellipsis").foregroundStyle(EP.text(.primary, on: .green)).frame(width: 44, height: 44).contentShape(Rectangle()) }
                                    .accessibilityLabel("Chat menu").accessibilityIdentifier("group.menu")
                                    .popover(isPresented: $menuOpen) {
                                        VStack(spacing: 0) {
                                            Button { menuOpen = false; showSearch = true } label: {
                                                ChatMenuRowLabel(title: ChatSearchCopy.menu, systemImage: "magnifyingglass")
                                            }
                                            .accessibilityIdentifier("group.menu.search")
                                            Button { menuOpen = false; openDetails(conversation.thread) } label: {
                                                ChatMenuRowLabel(title: GroupDetailsCopy.detailsTitle(kind: conversation.thread.kind), systemImage: "info.circle")
                                            }
                                            .accessibilityIdentifier("group.menu.details")
                                            Button { menuOpen = false; showSettings = true } label: {
                                                ChatMenuRowLabel(title: GroupChatCopy.settings, systemImage: "gearshape")
                                            }
                                            .accessibilityIdentifier("group.menu.settings")
                                        }
                                        .padding(.horizontal, 16).frame(minWidth: 220)
                                        .presentationCompactAdaptation(.popover)
                                    }
                            } else {
                                Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
                            }
                        }
                    }
                    if DirectChat.isOneToOne(conversation.thread), !DirectChat.menu(conversation.thread, muted: muteState.value).isEmpty || viewedDate != nil {
                        trailingCluster(thread: conversation.thread)
                    }
                }
            } else if let failed {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
            } else {
                ProgressView()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .alert(ThreadDateCopy.removeTitle(date: removingDate.map { ThreadDates.shortLabel($0.date) ?? $0.date } ?? ""), isPresented: Binding(get: { removingDate != nil }, set: { if !$0 { removingDate = nil } }), presenting: removingDate) { row in
            Button(ThreadDateCopy.removeConfirm, role: .destructive) { Task { await hideDate(row) } }
            Button(ThreadDateCopy.cancel, role: .cancel) {}
        } message: { _ in
            Text(ThreadDateCopy.removeMessage)
        }
        .onChange(of: visible) { _, nowVisible in if !nowVisible { clearConversation() } }
        .sheet(item: $aliasCard, onDismiss: restoreFocus) { card in
            if card.context.accepts(currentContext()) {
                AliasCardSheet(name: card.name)
            } else {
                Color.clear.onAppear { aliasCard = nil }
            }
        }
        .navigationDestination(isPresented: $showDetails) {
            if let conversation, GroupChat.isAdultGroup(conversation.thread), ChatRead.visible(loaded: loadedContext, current: currentContext()) {
                AdultGroupMemberListScreen(threadId: threadId, thread: conversation.thread, context: { currentContext() })
            } else if let conversation, GroupChat.isGroup(conversation.thread), ChatRead.visible(loaded: loadedContext, current: currentContext()) {
                if capabilities.enabled(.eventDetails), let sessionId = EventDetailsLink.sessionId(for: conversation.thread, coachSide: coachSide) {
                    EventDetailsScreen(sessionId: sessionId)
                } else {
                    GroupDetailsScreen(threadId: threadId, subtitle: GroupChat.header(conversation.thread)?.subtitle, kind: conversation.thread.kind, context: { currentContext() }) { page in
                        pins = page
                        pinsFor = currentContext()
                    }
                }
            }
        }
        .navigationDestination(isPresented: $showSearch) {
            if conversation != nil, ChatRead.visible(loaded: loadedContext, current: currentContext()) {
                ChatSearchScreen(threadId: threadId, context: { currentContext() }, backToChat: { showSearch = false })
            }
        }
        .navigationDestination(isPresented: $showSettings) {
            if let conversation, ChatRead.visible(loaded: loadedContext, current: currentContext()) {
                if DirectChat.isOneToOne(conversation.thread) {
                    DirectSettingsScreen(threadId: threadId, thread: conversation.thread, messages: conversation.messages, mute: $muteState) { initiating in await refresh(initiatedBy: initiating) }
                } else {
                    GroupSettingsScreen(threadId: threadId, thread: conversation.thread, membership: nil, mute: $muteState, notify: $notifyState, accepted: settingsAccepted(), live: { settingsAccepted() }, context: { currentContext() }, recover: { await refreshAccepted(initiatedBy: $0) }) { initiating in await refresh(initiatedBy: initiating) }
                }
            }
        }
        .sheet(isPresented: $showInvite) {
            if let playerId = invitePlayerId {
                InviteSheet(playerId: playerId, finished: {}, onPrivate: { inviteBook = $0 }, onSent: { sentInvite = $0; showInvite = false }, addressee: inviteAddressee)
            }
        }
        .navigationDestination(item: $sentInvite) { sent in
            InviteSentScreen(sent: sent, done: { if sentQueue.isEmpty { sentInvite = nil } else { sentInvite = sentQueue.removeFirst() } })
        }
        .sheet(isPresented: Binding(get: { inviteGroupIds != nil }, set: { if !$0 { inviteGroupIds = nil } }), onDismiss: {
            if !sentQueue.isEmpty { sentInvite = sentQueue.removeFirst() }
        }) {
            groupInviteSheet()
        }
        .navigationDestination(item: $inviteBook) { book in
            if let settings = inviteSettings {
                AvailabilityBookScreen(slug: settings.slug, role: ProviderBookEntry.role(offersCoaching: settings.offersCoaching, offersHitting: settings.offersHitting), invite: InviteContext(player: book, coachName: settings.displayName, methods: settings.payHow.methodChoices.filter(\.allowed).map(\.value), done: { inviteBook = nil }))
                    .sagePush()
            }
        }
        .task {
            while !Task.isCancelled {
                await refresh()
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .task(id: loadedContext) { await loadPins() }
        .onChange(of: session.dataVersion) { _, _ in Task { await loadPins() } }
    }

    @ViewBuilder
    private func pinMenu(_ message: ChatMessage) -> some View {
        if canPin, let pins, pinsFor?.accepts(currentContext()) == true, GroupRecords.pinnable(kind: message.kind, body: message.body) {
            if let pinId = GroupRecords.pinId(for: message.id, in: pins) {
                Button(GroupDetailsCopy.unpin) { Task { await unpin(pinId) } }
            } else {
                Button(GroupDetailsCopy.pin) { Task { await pin(message.id) } }
            }
        }
    }

    private func loadPins() async {
        guard let conversation, GroupChat.hasRecords(conversation.thread) else { return }
        let started = currentContext()
        guard started.userId != nil else { return }
        do {
            let details = try await session.api.run(.messagesGroupDetails, ThreadIdInput(threadId: threadId))
            guard !Task.isCancelled, started.accepts(currentContext()) else { return }
            pins = details.pins
            pinsFor = started
            canPin = GroupRecords.canPin(details)
        } catch {
            guard !Task.isCancelled, started.accepts(currentContext()) else { return }
            session.handle(error)
            if error.status == 403 || error.status == 404 {
                pins = nil
                pinsFor = nil
                canPin = false
            }
        }
    }

    private func pin(_ messageId: String) async {
        let started = currentContext()
        guard let change = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesPin, PinInput(threadId: threadId, messageId: messageId)) }) else { return }
        guard started.accepts(currentContext()) else { return }
        pins = change.pins
        pinsFor = started
        pinIndex = 0
        toasts.success(GroupDetailsCopy.pinned)
    }

    private func unpin(_ pinId: String) async {
        let started = currentContext()
        guard let change = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesUnpin, UnpinInput(threadId: threadId, pinId: pinId)) }) else { return }
        guard started.accepts(currentContext()) else { return }
        pins = change.pins
        pinsFor = started
        pinIndex = 0
        toasts.success(GroupDetailsCopy.unpinned)
    }

    // Build 83 slice F: series date rows + per-viewer date removal.
    private var viewedDate: ThreadDate? {
        guard let conversation else { return nil }
        return ThreadDates.viewed(in: conversation.thread.dates, threadId: conversation.thread.id)
    }

    private var threadDateRows: [ThreadDate] {
        guard let conversation else { return [] }
        return ThreadDates.rows(conversation.thread.dates, threadId: conversation.thread.id)
    }

    @ViewBuilder
    private func threadDatesSection() -> some View {
        if let viewed = viewedDate {
            dateBanner(viewed)
        } else {
            let rows = threadDateRows
            if !rows.isEmpty {
                VStack(spacing: 0) {
                    ForEach(rows) { row in dateRow(row) }
                }
            }
        }
    }

    private func dateBanner(_ row: ThreadDate) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(ThreadDates.shortLabel(row.date) ?? row.date).font(.headline).epText(.primary)
                Text(conversation?.thread.title ?? "").font(.caption).epText(.secondary).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button {
                if let offeringId = conversation?.thread.offeringId {
                    navigator.open(.series(id: offeringId), isProvider: session.account?.isProvider ?? false)
                } else if let eventId = conversation?.thread.eventId {
                    navigator.open(.event(id: eventId), isProvider: session.account?.isProvider ?? false)
                }
            } label: {
                Text(ThreadDateCopy.allDates)
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.plain)
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityLabel(ThreadDateCopy.allDates)
            .accessibilityIdentifier("thread.dates.all")
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.horizontal).padding(.vertical, 8)
        .accessibilityIdentifier("thread.datebanner")
    }

    @ViewBuilder
    private func dateRow(_ row: ThreadDate) -> some View {
        let label = ThreadDates.shortLabel(row.date) ?? row.date
        if let target = row.threadId {
            Button { navigator.open(.conversation(id: target), isProvider: session.account?.isProvider ?? false) } label: {
                HStack(spacing: 10) {
                    Image(systemName: "calendar").foregroundStyle(SagePaint.secondaryText).frame(width: 16)
                    Text(label).epText(.primary)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("thread.date.\(row.date)")
        } else {
            HStack(spacing: 10) {
                Image(systemName: "calendar").foregroundStyle(SagePaint.secondaryText).frame(width: 16)
                Text(label).epText(.primary)
                Spacer(minLength: 0)
                Text(ThreadDateCopy.noThreadYet).font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .accessibilityIdentifier("thread.date.\(row.date)")
        }
    }

    private func hideDate(_ row: ThreadDate) async {
        let started = currentContext()
        guard let result = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesHideThreadDate, ThreadDateInput(threadId: threadId, date: row.date)) }) else { return }
        guard result.hidden, started.accepts(currentContext()) else { return }
        toasts.success(ThreadDateCopy.removedToast(date: ThreadDates.shortLabel(row.date) ?? row.date))
        navigator.popToRootTab(.chat)
    }

    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {
        HStack(alignment: .top, spacing: 4) {
            if ChatProfileTap.showsAvatar(message, threadKind: threadKind) { avatar(message, threadKind: threadKind) }
            VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
                VStack(alignment: .leading, spacing: 2) {
                    if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(EP.ink) }
                    groupBubbleBody(message)
                }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .chatBubbleOrAnnouncementLook(mine: message.mine, announcement: message.isAnnouncement)
                    .contextMenu { pinMenu(message) }
                Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                sentViaLabel(message)
            }
            if message.mine { groupOwnFace(message, threadKind: threadKind) }
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
    }

    @ViewBuilder
    private func groupRow(_ message: ChatMessage, threadKind: String) -> some View {
        switch GroupRowStyle.of(kind: message.kind) {
        case .neutralLine: groupNeutralLine(message)
        case .bubble: bubble(message, threadKind: threadKind)
        }
    }

    private func groupRows(_ conversation: Conversation) -> [ChatRow] {
        UpdateRuns.group(conversation.messages, calendar: ChatMessageTime.calendar(),
                         cut: UpdateRuns.Cut(older: conversation.messages.count >= UpdateRuns.windowRows, newer: false))
    }

    @ViewBuilder
    private func groupRowsView(_ conversation: Conversation, threadKind: String) -> some View {
        let rows = groupRows(conversation)
        let firsts = UpdateRuns.firstOfDay(rows)
        ForEach(rows) { row in groupChatRow(row, threadKind: threadKind, firstOfDay: firsts).id(row.id) }
    }

    @ViewBuilder
    private func directRowsView(_ conversation: Conversation, threadKind: String) -> some View {
        let rows = directRows(conversation)
        let firsts = UpdateRuns.firstOfDay(rows)
        ForEach(rows) { row in directRow(row, threadKind: threadKind, firstOfDay: firsts).id(row.id) }
    }

    @ViewBuilder
    private func groupChatRow(_ row: ChatRow, threadKind: String, firstOfDay: Set<String>) -> some View {
        switch row {
        case .message(let message):
            if firstOfDay.contains(message.id) {
                VStack(spacing: 0) {
                    dateChip(ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar()))
                    groupRow(message, threadKind: threadKind).padding(.top, 16)
                }
            } else if UpdateRuns.isTypedUpdate(message) {
                groupRow(message, threadKind: threadKind).padding(.top, 16)
            } else { groupRow(message, threadKind: threadKind) }
        case .run(let run):
            let open = openRuns.contains(run.key)
            let first = run.messages.first.map { firstOfDay.contains($0.id) } ?? false
            VStack(spacing: 16) {
                if first { dateChip(run.day) }
                Button { toggleRun(run.key) } label: {
                    HStack(spacing: 10) {
                        Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)
                        if (conversation?.thread.needsAction ?? false) && run.messages.contains(where: { isAnswerable($0) }) {
                            Circle().fill(Color(red: 0.85, green: 0.45, blue: 0.05)).frame(width: 9, height: 9)
                                .accessibilityLabel("Needs your answer")
                        }
                        Text(open ? "Hide \(run.messages.count) updates ⌃" : UpdateRuns.label(count: run.messages.count) + " ›")
                            .font(.footnote.weight(.semibold)).foregroundStyle(ChatMutedStyle()).lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                        Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)
                    }
                    .frame(minHeight: 44)
                    .padding(.horizontal, 56)
                    .padding(.top, 16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .transaction { $0.animation = nil }
                .accessibilityValue(open ? "Expanded" : "Collapsed")
                .accessibilityIdentifier("conversation.updates")
                if open { ForEach(run.messages) { groupRow($0, threadKind: threadKind) } }
            }
        }
    }

    @ViewBuilder
    private func groupNeutralLine(_ message: ChatMessage) -> some View {
        let rendered = loadedContext
        let stale = ChatRowCopy.hidesStaleAction(kind: message.updateKind)
        let link = !stale ? ChatRowCopy.actionLink(message, coachSide: coachSide) : nil
        let secondLink = !stale ? message.secondAction.flatMap({ ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)) }) : nil
        VStack(spacing: 2) {
            if let link, let action = message.updateAction {
                Button { activateUpdate(message.id, expecting: link, rendered: rendered) } label: {
                    VStack(spacing: 2) {
                        (Text(viewerLine(message, viewerId: viewerId)).font(.footnote).foregroundStyle(ChatMutedStyle())
                                                + Text("\u{a0}·\u{a0}").font(.footnote).foregroundStyle(ChatMutedStyle())
                        + Text(cueWords(action.label)).font(.footnote.weight(.semibold)).foregroundStyle(EP.green))
                            .multilineTextAlignment(.center)
                            .lineSpacing(12.5 * 0.35)
                        updateTimeNote(message)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(SyslinePressStyle())
                .accessibilityIdentifier("conversation.update.action")
            } else if let secondLink, let second = message.secondAction {
                Button { activateUpdate(message.id, expecting: secondLink, rendered: rendered) } label: {
                    VStack(spacing: 2) {
                        Text(second.label).font(.footnote).foregroundStyle(ChatMutedStyle())
                        updateTimeNote(message)
                    }
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(SyslinePressStyle())
                .accessibilityIdentifier("conversation.update.secondAction")
            } else {
                VStack(spacing: 2) {
                    Text(viewerLine(message, viewerId: viewerId)).font(.footnote).multilineTextAlignment(.center).foregroundStyle(ChatMutedStyle()).lineSpacing(12.5 * 0.35)
                    updateTimeNote(message)
                }
            }
            UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId, first: message.updateAction, second: message.secondAction,
                                firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer", tall: true)
        }
        .padding(.horizontal, 56)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder
    private func groupBubbleBody(_ message: ChatMessage) -> some View {
        bubbleContent(message)
    }

    @ViewBuilder
    private func groupOwnFace(_ message: ChatMessage, threadKind: String) -> some View {
        switch ChatProfileTap.groupOwnFace(message, threadKind: threadKind, loaded: loadedContext, current: currentContext()) {
        case .none:
            EmptyView()
        case .generated(let name):
            Avatar(name: name, photoUrl: nil, size: avatarSize).frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)
        case .photo(let name, let url):
            Avatar(name: name, photoUrl: url, size: avatarSize).frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)
        }
    }

    private func directRows(_ conversation: Conversation) -> [ChatRow] {
        UpdateRuns.group(conversation.messages, calendar: ChatMessageTime.calendar(), cut: UpdateRuns.Cut(older: conversation.messages.count >= UpdateRuns.windowRows, newer: false))
    }

    private func todayUpdates(_ conversation: Conversation) -> [ChatMessage] {
        let calendar = ChatMessageTime.calendar()
        let today = ChatMessageTime.civilDay(Date(), calendar: calendar)
        return conversation.messages.filter {
            UpdateRuns.isTypedUpdate($0) && ChatMessageTime.civilDay($0.createdAt, calendar: calendar) == today
        }
    }

    @ViewBuilder
    private func directRow(_ row: ChatRow, threadKind: String, firstOfDay: Set<String>) -> some View {
        switch row {
        case .message(let message):
            if firstOfDay.contains(message.id) {
                VStack(spacing: 0) {
                    dateChip(ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar()))
                    Group {
                        if message.location != nil || message.contact != nil { directBubble(message, threadKind: threadKind) }
                        else if message.kind == "text" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) }
                        else if message.updateKind == ChatRowCopy.inviteKind, inviteBubbleDetail(message) != nil { inviteBubble(message, threadKind: threadKind) }
                        else { directSystemLine(message) }
                    }.padding(.top, 16)
                }
            } else if message.location != nil || message.contact != nil { directBubble(message, threadKind: threadKind) }
            else if message.kind == "text" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) }
            else if message.updateKind == ChatRowCopy.inviteKind, inviteBubbleDetail(message) != nil {
                inviteBubble(message, threadKind: threadKind, firstOfDay: firstOfDay)
            }
            else { directSystemLine(message).padding(.top, 16) }
        case .run(let run):
            let open = openRuns.contains(run.key)
            let first = run.messages.first.map { firstOfDay.contains($0.id) } ?? false
            VStack(spacing: 16) {
                if first { dateChip(run.day) }
                Button { toggleRun(run.key) } label: {
                    HStack(spacing: 10) {
                        Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)
                        if (conversation?.thread.needsAction ?? false) && run.messages.contains(where: { isAnswerable($0) }) {
                            Circle().fill(Color(red: 0.85, green: 0.45, blue: 0.05)).frame(width: 9, height: 9)
                                .accessibilityLabel("Needs your answer")
                        }
                        Text(open ? "Hide \(run.messages.count) updates ⌃" : UpdateRuns.label(count: run.messages.count) + " ›")
                            .font(.footnote.weight(.semibold)).foregroundStyle(ChatMutedStyle()).lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                        Rectangle().fill(EP.syslineBorder).frame(minWidth: 0, maxWidth: .infinity).frame(height: 1)
                    }
                    .frame(minHeight: 44)
                    .padding(.horizontal, 56)
                    .padding(.top, 16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .transaction { $0.animation = nil }
                .accessibilityValue(open ? "Expanded" : "Collapsed")
                .accessibilityIdentifier("conversation.updates")
                if open { ForEach(run.messages) { directSystemLine($0) } }
            }
        }
    }

    private var coachSide: Bool { (session.account?.isProvider ?? false) && conversation?.thread.coach == true }

    private var viewerId: String? { session.account?.userId }

    private var peerFirstName: String? {
        guard let label = conversation?.thread.peer?.label else { return nil }
        return label.split(separator: " ").first.map(String.init)
    }

    private func activateUpdate(_ id: String, expecting: AppLink, rendered: GroupContext?) {
        let tapContext = currentContext()
        guard let conversation,
              let link = ChatRowCopy.tapLink(messageId: id, expecting: expecting, in: conversation.messages, threadKind: conversation.thread.kind, rendered: rendered, loaded: loadedContext, current: tapContext, readSucceeded: readSucceeded, coachSide: coachSide),
              tapContext.accepts(currentContext()) else { return }
        navigator.open(link, isProvider: session.account?.isProvider ?? false)
    }

    private func toggleRun(_ key: String) {
        if openRuns.contains(key) { openRuns.remove(key) } else { openRuns.insert(key) }
    }

    @ViewBuilder
    private func directSystemLine(_ message: ChatMessage) -> some View {
        let rendered = loadedContext
        let stale = ChatRowCopy.hidesStaleAction(kind: message.updateKind)
        let link = !message.mine && !stale ? ChatRowCopy.actionLink(message, coachSide: coachSide) : nil
        let secondLink = !message.mine && !stale ? message.secondAction.flatMap({ ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)) }) : nil
        let answers = UpdateAnswerButtons.answersShown(kind: message.updateKind, bookingId: message.updateBookingId, first: message.updateAction, second: message.secondAction, canAct: !message.mine)
        let directional = message.updateKind == ChatRowCopy.inviteKind || message.updateKind == ChatRowCopy.bookingMovedKind
        let inset: Edge.Set = directional ? (coachSide ? .leading : .trailing) : .horizontal
        VStack(spacing: 2) {
            if answers {
                VStack(spacing: 6) {
                    Text(viewerLine(message, viewerId: viewerId)).font(.footnote).multilineTextAlignment(.center).foregroundStyle(EP.ink)
                    updateTimeNote(message)
                    if message.updateKind == ChatRowCopy.inviteKind, let bookingId = message.updateBookingId {
                        InviteLessonBlock(bookingId: bookingId, cancelled: message.updateInviteState == "cancelled" || message.updateInviteState == "expired")
                    }
                    UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId, first: message.updateAction, second: message.secondAction,
                                        firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer", tall: true, canAct: !message.mine, card: true,
                                        inviteState: message.updateInviteState, isOwnInvite: coachSide, cancelFirstName: inviteFirstName(message, viewerId: viewerId) ?? peerFirstName)
                }
            } else if let link, let action = message.updateAction {
                Button { activateUpdate(message.id, expecting: link, rendered: rendered) } label: {
                    VStack(spacing: 2) {
                        (Text(viewerLine(message, viewerId: viewerId)).font(.footnote).foregroundStyle(ChatMutedStyle())
                                                + Text("\u{a0}·\u{a0}").font(.footnote).foregroundStyle(ChatMutedStyle())
                        + Text(cueWords(action.label)).font(.footnote.weight(.semibold)).foregroundStyle(EP.green))
                            .multilineTextAlignment(.center)
                            .lineSpacing(12.5 * 0.35)
                        updateTimeNote(message)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(SyslinePressStyle())
                .accessibilityIdentifier("conversation.update.action")
            } else if let secondLink, let second = message.secondAction {
                Button { activateUpdate(message.id, expecting: secondLink, rendered: rendered) } label: {
                    VStack(spacing: 2) {
                        Text(second.label).font(.footnote).foregroundStyle(ChatMutedStyle())
                        updateTimeNote(message)
                    }
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(SyslinePressStyle())
                .accessibilityIdentifier("conversation.update.secondAction")
            } else {
                VStack(spacing: 2) {
                    Text(viewerLine(message, viewerId: viewerId)).font(.footnote).multilineTextAlignment(.center).foregroundStyle(ChatMutedStyle()).lineSpacing(12.5 * 0.35)
                    updateTimeNote(message)
                }
            }
        }
        .padding(.top, answers || directional ? 12 : 0)
        .padding(.horizontal, answers || directional ? 12 : 0)
        .padding(.bottom, answers || directional ? 8 : 0)
        .frame(maxWidth: directional ? .infinity : nil)
        .background {
            if answers || directional {
                RoundedRectangle(cornerRadius: 14).fill(EP.syslineCard)
                    .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(EP.syslineBorder, lineWidth: 1) }
            }
        }
        .padding(inset, 56)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .contain)
    }


    private func directBubble(_ message: ChatMessage, threadKind: String) -> some View {
        ChatRowWidth(kind: .message(mine: message.mine)) {
            HStack(alignment: .top, spacing: 4) {
                if !message.mine { avatar(message, threadKind: threadKind) }
                VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
                    VStack(alignment: .leading, spacing: 2) {
                        if let author = ChatRowCopy.author(message) { Text(author).chatAuthorLook(mine: message.mine) }
                        bubbleContent(message)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .chatBubbleLook(mine: message.mine)
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                sentViaLabel(message)
                }
            }
        }
    }

    @ViewBuilder
    private func sentViaLabel(_ message: ChatMessage) -> some View {
        if message.mine, capabilities.enabled(.connector), let via = message.sentViaAgent, via.hasPrefix("mcp:") {
            HStack(spacing: 4) {
                Image(systemName: "sparkles").font(.caption2)
                Text(ConnectorCopy.viaLabel).font(.caption2)
            }
            .foregroundStyle(SagePaint.secondaryText)
            .accessibilityIdentifier("conversation.sentViaAgent")
        }
    }

    @ViewBuilder
    private func inviteBubble(_ message: ChatMessage, threadKind: String, firstOfDay: Set<String> = []) -> some View {
        let mine = coachSide
        let peer = conversation?.thread.peer?.label ?? ""
        let author: String? = (!mine && !peer.isEmpty) ? peer : nil
        let row = ChatRowWidth(kind: .message(mine: mine)) {
            HStack(alignment: .top, spacing: 4) {
                if let author {
                    face(Avatar(name: author, photoUrl: nil, size: avatarSize), message: message, threadKind: threadKind, current: currentContext())
                }
                VStack(alignment: mine ? .trailing : .leading, spacing: 2) {
                    inviteBubbleContent(message, author: author)
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
        if firstOfDay.contains(message.id) {
            VStack(spacing: 0) {
                dateChip(ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar()))
                row.padding(.top, 16)
            }
        } else {
            row
        }
    }

    @ViewBuilder
    private func inviteBubbleContent(_ message: ChatMessage, author: String?) -> some View {
        switch inviteBubbleDetail(message) {
        case .booking(let bookingId):
            InviteBubbleBookingCard(message: message, bookingId: bookingId, coachSide: coachSide, author: author,
                cancelName: inviteFirstName(message, viewerId: viewerId) ?? peerFirstName)
        case .event(let eventId):
            InviteBubbleEventCard(message: message, eventId: eventId, coachSide: coachSide, author: author,
                actionLabel: cueWords(message.updateAction?.label ?? message.secondAction?.label ?? "View invite"),
                link: ChatRowCopy.actionLink(message, coachSide: coachSide), onOpen: { link in
                activateUpdate(message.id, expecting: link, rendered: loadedContext)
            })
        case nil:
            Text(viewerLine(message, viewerId: viewerId)).font(.subheadline)
        }
    }

    private struct InviteBubbleBookingCard: View {
        let message: ChatMessage
        let bookingId: String
        let coachSide: Bool
        let author: String?
        let cancelName: String?
        @Environment(SessionStore.self) private var session
        @State private var detail: BookingDetail?

        private var cancelled: Bool { message.updateInviteState == "cancelled" || message.updateInviteState == "expired" }

        private var tint: (label: String, fill: Color, ink: Color)? {
            inviteKindChip(inviteKind: message.updateInviteKind, detailKind: detail?.session.kind)
        }

        private var whenLine: String? {
            guard let detail else { return nil }
            let day = VamoFormat.date(detail.session.startsAt, timeZone: detail.session.timezone)
            let start = CalendarAgenda.clock(detail.session.startsAt, zone: detail.session.timezone)
            let end = CalendarAgenda.clock(detail.session.endsAt, zone: detail.session.timezone)
            return "\(day) \u{00B7} \(start)\u{2013}\(end)"
        }

        var body: some View {
            VStack(alignment: .leading, spacing: 8) {
                if let author { Text(author).font(.caption2.weight(.semibold)).foregroundStyle(tint?.ink ?? EP.ink) }
                if let detail {
                    HStack(spacing: 8) {
                        Text(detail.session.title)
                            .font(.system(size: 15).weight(.semibold))
                            .foregroundStyle(cancelled ? SagePaint.secondaryText : (tint?.ink ?? EP.ink))
                            .strikethrough(cancelled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let tint {
                            Text(tint.label).font(.system(size: 11).weight(.bold)).foregroundStyle(tint.ink)
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .background(Color.white.opacity(0.87), in: Capsule())
                        }
                    }
                    if let when = whenLine { Text(when).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                    if let place = detail.session.locationName, !place.isEmpty { Text(place).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                    if let tint {
                        Text(VamoFormat.money(detail.booking.priceCents)).font(.system(size: 15).weight(.bold)).foregroundStyle(tint.ink)
                            .padding(.horizontal, 12).padding(.vertical, 4)
                            .background(Color.white.opacity(0.87), in: RoundedRectangle(cornerRadius: 10))
                    } else {
                        Text(VamoFormat.money(detail.booking.priceCents)).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                    }
                } else {
                    Text(message.updateTitle ?? "Invitation").font(.system(size: 15).weight(.semibold)).foregroundStyle(tint?.ink ?? EP.ink)
                }
                UpdateAnswerButtons(kind: message.updateKind, bookingId: message.updateBookingId, first: message.updateAction, second: message.secondAction,
                    firstId: "conversation.update.answer", secondId: "conversation.update.secondAnswer", tall: true, canAct: true, card: true,
                    inviteState: message.updateInviteState, isOwnInvite: coachSide, cancelFirstName: cancelName, accent: tint?.ink)
            }
            .padding(.horizontal, 14).padding(.top, 13).padding(.bottom, 8)
            .frame(maxWidth: 274, alignment: .leading)
            .background(tint?.fill ?? EP.white, in: RoundedRectangle(cornerRadius: 16))
            .overlay {
                if let tint { RoundedRectangle(cornerRadius: 16).strokeBorder(tint.ink.opacity(0.26), lineWidth: 1) }
                else { RoundedRectangle(cornerRadius: 16).strokeBorder(EP.syslineBorder, lineWidth: 1) }
            }
            .frame(maxWidth: .infinity, alignment: coachSide ? .trailing : .leading)
            .accessibilityIdentifier("conversation.invite.card.\(bookingId)")
            .task { await load() }
        }

        private func load() async {
            guard detail == nil else { return }
            detail = try? await session.api.run(.bookingsGet, BookingInput(bookingId: bookingId))
        }
    }

    private struct InviteBubbleEventCard: View {
        let message: ChatMessage
        let eventId: String
        let coachSide: Bool
        let author: String?
        let actionLabel: String
        let link: AppLink?
        let onOpen: (AppLink) -> Void
        @Environment(SessionStore.self) private var session
        @State private var event: EventPublic?

        private var tint: (label: String, fill: Color, ink: Color)? {
            inviteKindChip(inviteKind: message.updateInviteKind, detailKind: event?.event.kind)
        }

        private var whenLine: String? {
            guard let event, !event.days.isEmpty else { return nil }
            let days = event.days
            guard let first = days.first else { return nil }
            if days.count == 1 {
                let start = CalendarAgenda.clock(first.startsAt, zone: event.event.timezone)
                let end = CalendarAgenda.clock(first.endsAt, zone: event.event.timezone)
                return "\(ThreadDates.shortLabel(first.date) ?? first.date) \u{00B7} \(start)\u{2013}\(end)"
            }
            let last = days.last!
            return "\(ThreadDates.shortLabel(first.date) ?? first.date)\u{2013}\(ThreadDates.shortLabel(last.date) ?? last.date)"
        }

        var body: some View {
            VStack(alignment: .leading, spacing: 8) {
                if let author { Text(author).font(.caption2.weight(.semibold)).foregroundStyle(tint?.ink ?? EP.ink) }
                if let event {
                    HStack(spacing: 8) {
                        Text(event.event.title)
                            .font(.system(size: 15).weight(.semibold)).foregroundStyle(tint?.ink ?? EP.ink)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if let tint {
                            Text(tint.label).font(.system(size: 11).weight(.bold)).foregroundStyle(tint.ink)
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .background(Color.white.opacity(0.87), in: Capsule())
                        }
                    }
                    if let when = whenLine { Text(when).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                    if let place = event.event.locationName, !place.isEmpty { Text(place).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText) }
                    if let cents = event.event.priceFromCents {
                        if let tint {
                            Text(VamoFormat.money(cents)).font(.system(size: 15).weight(.bold)).foregroundStyle(tint.ink)
                                .padding(.horizontal, 12).padding(.vertical, 4)
                                .background(Color.white.opacity(0.87), in: RoundedRectangle(cornerRadius: 10))
                        } else {
                            Text(VamoFormat.money(cents)).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                } else {
                    Text(message.updateTitle ?? "Invitation").font(.system(size: 15).weight(.semibold)).foregroundStyle(tint?.ink ?? EP.ink)
                }
                if let link {
                    Button { onOpen(link) } label: {
                        Text(actionLabel).font(.footnote.weight(.semibold)).foregroundStyle(EP.green)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("conversation.invite.eventAction")
                }
            }
            .padding(.horizontal, 14).padding(.top, 13).padding(.bottom, 8)
            .frame(maxWidth: 274, alignment: .leading)
            .background(tint?.fill ?? EP.white, in: RoundedRectangle(cornerRadius: 16))
            .overlay {
                if let tint { RoundedRectangle(cornerRadius: 16).strokeBorder(tint.ink.opacity(0.26), lineWidth: 1) }
                else { RoundedRectangle(cornerRadius: 16).strokeBorder(EP.syslineBorder, lineWidth: 1) }
            }
            .frame(maxWidth: .infinity, alignment: coachSide ? .trailing : .leading)
            .accessibilityIdentifier("conversation.invite.eventCard.\(eventId)")
            .task { await load() }
        }

        private func load() async {
            guard event == nil else { return }
            event = try? await session.api.run(.eventsView, EventIdInput(eventId: eventId))
        }
    }

    @ViewBuilder
    private func bubbleContent(_ message: ChatMessage) -> some View {
        if let location = message.location {
            LocationCardView(location: location, address: nil)
        } else if let contact = message.contact {
            ContactCardView(contact: contact, roleLine: nil, onViewPage: contactPageLink(contact, isProvider: session.account?.isProvider ?? false).map { link in { navigator.open(link, isProvider: false) } })
        } else if message.isAnnouncement {
            VStack(alignment: .leading, spacing: GroupLookSpec.announcementLabelGap) {
                AnnouncementLabel()
                Text(message.displayText)
            }
        } else {
            Text(message.displayText)
        }
    }

    @ViewBuilder
    private func avatar(_ message: ChatMessage, threadKind: String) -> some View {
        let current = currentContext()
        switch ChatProfileTap.face(message, threadKind: threadKind, loaded: loadedContext, current: current) {
        case .none:
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        case .generated(let name):
            face(Avatar(name: name, photoUrl: nil, size: avatarSize), message: message, threadKind: threadKind, current: current)
        case .photo(let name, let url):
            face(Avatar(name: name, photoUrl: url, size: avatarSize), message: message, threadKind: threadKind, current: current)
        }
    }

    @ViewBuilder
    private func face(_ picture: Avatar, message: ChatMessage, threadKind: String, current: GroupContext) -> some View {
        if ChatProfileTap.isTappable(message, threadKind: threadKind, loaded: loadedContext, current: current, actionable: readSucceeded) {
            Button { activate(message.id) } label: { picture.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityLabel(ChatProfileTap.accessibilityLabel(message, threadKind: threadKind, loaded: loadedContext, current: current, actionable: readSucceeded) ?? message.senderName)
                .accessibilityFocused($focusedAvatar, equals: message.id)
                .accessibilityIdentifier("conversation.avatar")
        } else {
            picture.frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)
        }
    }

    private func activate(_ id: String) {
        let tapContext = currentContext()
        guard let conversation, let message = conversation.messages.first(where: { $0.id == id }) else { return }
        switch ChatProfileTap.action(message, threadKind: conversation.thread.kind, loaded: loadedContext, current: tapContext, actionable: readSucceeded) {
        case .provider(let slug):
            guard tapContext.accepts(currentContext()) else { return }
            navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)
        case .aliasCard(let name):
            guard tapContext.accepts(currentContext()) else { return }
            returnFocus = id
            aliasCard = AliasCard(messageId: id, name: name, context: tapContext)
        case .inert:
            break
        }
    }

    @ViewBuilder
    private func peerAvatar(_ thread: Conversation.Thread) -> some View {
        let current = currentContext()
        switch ChatPeerHeader.face(thread, loaded: loadedContext, current: current) {
        case .none:
            EmptyView()
        case .generated(let name):
            peerFace(Avatar(name: name, photoUrl: nil, size: 36), thread: thread, current: current)
        case .photo(let name, let url):
            peerFace(Avatar(name: name, photoUrl: url, size: 36), thread: thread, current: current)
        }
    }

    @ViewBuilder
    private func peerFace(_ picture: Avatar, thread: Conversation.Thread, current: GroupContext) -> some View {
        if ChatPeerHeader.isTappable(thread, loaded: loadedContext, current: current, actionable: readSucceeded) {
            Button { activatePeer() } label: { picture.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityLabel(ChatPeerHeader.accessibilityLabel(thread, loaded: loadedContext, current: current, actionable: readSucceeded) ?? "")
                .accessibilityIdentifier("conversation.peer")
        } else {
            Button { showSettings = true } label: {
                picture.frame(minWidth: 44, minHeight: 44).accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(GroupDetailsCopy.detailsTitle(kind: thread.kind))
            .accessibilityIdentifier("conversation.details")
        }
    }

    private func inviteCandidates(_ thread: Conversation.Thread) -> [(id: String, name: String)] {
        guard DirectChat.isOneToOne(thread), let peer = thread.peer, peer.shownAs == .real else { return [] }
        let kids = peer.children.filter { $0.invitable }.map { (id: $0.id, name: $0.name) }
        if !kids.isEmpty { return kids }
        if case .person(let playerId)? = peer.profile { return [(id: playerId, name: peer.label)] }
        return []
    }

    private func inviteTrayPlayers(_ ids: [String]) {
        inviteAddressee = conversation?.thread.peer?.label
        if ids.count == 1, let id = ids.first {
            DispatchQueue.main.async { requestInvite(playerId: id) }
        } else if ids.count > 1 {
            let known = conversation?.thread.people ?? []
            invitePickedNames = ids.compactMap { id in known.first { $0.playerId == id }?.name }.map { InviteOptions.firstName($0) }
            inviteGroupIds = ids
        }
    }

    private func leadingCluster(thread: Conversation.Thread) -> some View {
                    HStack(spacing: 4) {
                        Button { navigator.pop() } label: {
                            Image(systemName: "chevron.left")
                                .font(.body.weight(.semibold))
                                .foregroundStyle(EP.green)
                                .frame(width: 42, height: 42)
                                .background(EP.white, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Back")
                        if ChatPeerHeader.shows(thread, loaded: loadedContext, current: currentContext()) {
                            peerAvatar(thread)
                        }
                        if let identity = DirectChat.identity(thread) {
                            Button { showSettings = true } label: { DirectTitleView(identity: identity) }.buttonStyle(.plain).accessibilityIdentifier("conversation.title.details")
                        }
                    }
    }

    @ToolbarContentBuilder
    private func trailingCluster(thread: Conversation.Thread) -> some ToolbarContent {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), scheme == .light {
            ToolbarItem(placement: .topBarTrailing) { clusterRow(thread: thread) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarTrailing) { clusterRow(thread: thread) }
        }
        #else
        ToolbarItem(placement: .topBarTrailing) { clusterRow(thread: thread) }
        #endif
    }

    private func clusterRow(thread: Conversation.Thread) -> some View {
        HStack(spacing: 8) {
            if thread.pairBlocked != true, let slug = bookSlug(thread) {
                Button { navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false) } label: {
                    Text(ProviderBookEntry.label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.green)
                        .padding(.horizontal, 7)
                        .fixedSize(horizontal: true, vertical: true)
                        .frame(minWidth: 59, minHeight: 42)
                        .background(EP.white, in: Capsule())
                }
                .accessibilityIdentifier("conversation.book")
            }
            DirectMenuButton(openSearch: { showSearch = true }, openSettings: { showSettings = true }, removeDate: viewedDate.map { viewed in { removingDate = viewed } })
        }
    }

    private func groupPage(_ conversation: Conversation) -> some View {
        EPPageScreen(title: nil, header: {
            groupHeader(conversation)
        }) {
            VStack(spacing: 0) {
                if GroupChat.isGroup(conversation.thread), let pins, pinsFor?.accepts(currentContext()) == true {
                    PinBarView(pins: pins, index: $pinIndex, pinsContext: pinsFor, current: { currentContext() }, stillShown: { pinsFor?.accepts(currentContext()) == true })
                }
                threadDatesSection()
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(spacing: 8) {
                            if conversation.messages.isEmpty { Text("Say hello 👋").foregroundStyle(SagePaint.secondaryText).padding(.top, 40) }
                            if DirectChat.isOneToOne(conversation.thread) {
                                directRowsView(conversation, threadKind: conversation.thread.kind)
                            } else {
                                groupRowsView(conversation, threadKind: conversation.thread.kind)
                            }
                            Color.clear.frame(height: 1).id("bottom")
                        }
                        .padding()
                    }
                    .chatThreadBackground()
                    .dismissKeyboardOnTapOutside()
                    .onAppear { settle(proxy) }
                    .onReceive(NotificationCenter.default.publisher(for: .vvRevealLatest)) { note in
                        guard (note.object as? String) == threadId else { return }
                        revealBottom(proxy)
                    }
                    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                    .onChange(of: conversation.messages.count) { _, _ in settle(proxy) }
                }
                switch DirectChat.footer(conversation.thread) {
                case .composer:
                    MessageComposer(threadId: threadId, group: GroupChat.isGroup(conversation.thread), liveContext: { currentContext() }, sent: { await refresh() }, canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(conversation.thread).isEmpty, people: conversation.thread.people, onInvitePlayers: { inviteTrayPlayers($0) }).equatable()
                case .restricted(let text):
                    if DirectChat.isOneToOne(conversation.thread) && conversation.thread.iBlocked != true && conversation.thread.pairBlocked != true {
                        VStack(spacing: 6) {
                            Text(text)
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .padding(.horizontal).padding(.vertical, 8)
                                .background(.bar)
                                .accessibilityIdentifier("conversation.restricted")
                            TextField("Message", text: .constant(""))
                                .font(.system(size: 15))
                                .foregroundStyle(Color(.systemGray2))
                                .padding(.horizontal, 14)
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .background(Color(.systemGray5), in: RoundedRectangle(cornerRadius: 22))
                                .padding(.horizontal).padding(.bottom, 8)
                                .disabled(true)
                                .accessibilityIdentifier("conversation.reportedMessage")
                        }
                    } else {
                        Text(text)
                            .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .padding(.horizontal).padding(.vertical, 8)
                            .background(.bar)
                            .accessibilityIdentifier("conversation.restricted")
                    }
                }
            }
        }
    }

    private func groupHeader(_ conversation: Conversation) -> some View {
        ZStack(alignment: .trailing) {
            EPPageHeader(title: GroupChat.header(conversation.thread)?.title ?? conversation.thread.displayTitle, back: { navigator.pop() }, subtitle: GroupChat.header(conversation.thread)?.subtitle, bandHeight: 62, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
                .padding(.trailing, 56)
            Button { menuOpen = true } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(EP.text(.primary, on: .green))
                    .frame(width: 44, height: 44)
                    .background(EP.white, in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Chat menu")
            .accessibilityIdentifier("group.menu")
            .popover(isPresented: $menuOpen) {
                VStack(spacing: 0) {
                    Button { menuOpen = false; showSearch = true } label: {
                        ChatMenuRowLabel(title: ChatSearchCopy.menu, systemImage: "magnifyingglass")
                    }
                    .accessibilityIdentifier("group.menu.search")
                    Button { menuOpen = false; openDetails(conversation.thread) } label: {
                        ChatMenuRowLabel(title: GroupDetailsCopy.detailsTitle(kind: conversation.thread.kind), systemImage: "info.circle")
                    }
                    .accessibilityIdentifier("group.menu.details")
                    Button { menuOpen = false; showSettings = true } label: {
                        ChatMenuRowLabel(title: GroupChatCopy.settings, systemImage: "gearshape")
                    }
                    .accessibilityIdentifier("group.menu.settings")
                    if let viewed = viewedDate {
                        Button { menuOpen = false; removingDate = viewed } label: {
                            ChatMenuRowLabel(title: ThreadDateCopy.removeItem, systemImage: "eye.slash")
                        }
                        .accessibilityIdentifier("group.menu.remove-date")
                    }
                }
                .padding(.horizontal, 16).frame(minWidth: 220)
                .presentationCompactAdaptation(.popover)
            }
            .padding(.trailing, 20)
        }
    }

    private func groupInviteSheet() -> some View {
        let first = inviteGroupIds?.first ?? ""
        let ids = inviteGroupIds
        let names = invitePickedNames
        let peer = inviteAddressee
        let goPrivate: @MainActor (InviteTargets.Player) -> Void = { inviteBook = $0 }
        let goSent: @MainActor (InviteSent) -> Void = { sentQueue.append($0) }
        return InviteSheet(playerId: first, playerIds: ids, pickedNames: names, finished: {}, onPrivate: goPrivate, onSent: goSent, addressee: peer)
    }

    private func requestInvite(playerId: String) {
        invitePlayerId = playerId
        Task {
            do throws(APIError) {
                inviteSettings = try await session.api.run(.providerSettings)
                showInvite = true
            } catch {
                toasts.error(error)
            }
        }
    }

    private func bookSlug(_ thread: Conversation.Thread) -> String? {
        guard DirectChat.isOneToOne(thread), thread.coach == false,
              let peer = thread.peer, peer.shownAs == .real,
              case .provider(let slug)? = peer.profile, ChatProfileTap.isSafeSlug(slug) else { return nil }
        return slug
    }

    private func activatePeer() {
        let tapContext = currentContext()
        guard let conversation else { return }
        switch ChatPeerHeader.action(conversation.thread, loaded: loadedContext, current: tapContext, actionable: readSucceeded) {
        case .provider(let slug):
            guard tapContext.accepts(currentContext()) else { return }
            navigator.open(.provider(slug: slug), isProvider: session.account?.isProvider ?? false)
        case .inert:
            break
        }
    }

    private func clearConversation() {
        conversation = nil
        openRuns = []
        loadedContext = nil
        readSucceeded = true
        failed = nil
        aliasCard = nil
        returnFocus = nil
        focusedAvatar = nil
        menuOpen = false
        showSettings = false
        showDetails = false
        showSearch = false
        pins = nil
        pinsFor = nil
        canPin = false
        pinIndex = 0
        removingDate = nil
        notifyState.reset()
    }

    private func openDetails(_ thread: Conversation.Thread) {
        Task {
            if let link = await fullDetailsLink(thread, session: session, coachSide: coachSide, eventDetails: capabilities.enabled(.eventDetails)) {
                navigator.open(link, isProvider: session.account?.isProvider ?? false)
            } else {
                showDetails = true
            }
        }
    }

    private func dismissStaleAlias() {
        guard let card = aliasCard else { return }
        let current = currentContext()
        let stillAlias = conversation.flatMap { loaded in
            loaded.messages.first(where: { $0.id == card.messageId }).map {
                ChatProfileTap.action($0, threadKind: loaded.thread.kind, loaded: loadedContext, current: current, actionable: readSucceeded) == .aliasCard(name: card.name)
            }
        } ?? false
        if !card.context.accepts(current) || !stillAlias { aliasCard = nil }
    }

    private func restoreFocus() {
        guard let id = returnFocus else { return }
        returnFocus = nil
        guard let conversation, let message = conversation.messages.first(where: { $0.id == id }),
              ChatProfileTap.isTappable(message, threadKind: conversation.thread.kind, loaded: loadedContext, current: currentContext(), actionable: readSucceeded) else { return }
        focusedAvatar = id
    }

    private func settingsAccepted() -> Bool {
        PostingGate.accepted(readSucceeded: readSucceeded, loaded: loadedContext, current: currentContext())
    }

    private func currentContext() -> GroupContext {
        GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
    }

    private func settle(_ proxy: ScrollViewProxy) {
        guard let anchor = anchorMessageId, !jumpedAnchor else {
            revealBottom(proxy)
            return
        }
        if conversation?.messages.contains(where: { $0.id == anchor }) == true {
            jumpedAnchor = true
            proxy.scrollTo(anchor, anchor: .center)
        } else {
            Task { await loadAnchor(proxy, anchor) }
        }
    }

    private func revealBottom(_ proxy: ScrollViewProxy) {
        guard let conversation else { return }
        let rows = DirectChat.isOneToOne(conversation.thread) ? directRows(conversation) : groupRows(conversation)
        if let last = rows.last {
            proxy.scrollTo(last.id, anchor: .bottom)
        } else {
            proxy.scrollTo("bottom", anchor: .bottom)
        }
    }

    private func loadAnchor(_ proxy: ScrollViewProxy, _ anchor: String) async {
        guard !jumpedAnchor, let current = conversation, !Task.isCancelled else { return }
        guard let window = try? await session.api.run(.messagesReadAround, ReadAroundInput(threadId: threadId, messageId: anchor)),
              !Task.isCancelled else { return }
        var seen = Set(current.messages.map(\.id))
        var merged = current.messages
        for message in window.messages where seen.insert(message.id).inserted { merged.append(message) }
        merged.sort { ($0.createdAt, $0.id) < ($1.createdAt, $1.id) }
        if merged.contains(where: { $0.id == anchor }) {
            conversation = Conversation(thread: current.thread, messages: merged)
        } else {
            jumpedAnchor = true
            proxy.scrollTo("bottom")
        }
    }

    private func refreshAccepted(initiatedBy initiating: GroupContext) async -> Bool {
        let accepted = await refreshResult(initiatedBy: initiating)
        return accepted && initiating.accepts(currentContext())
    }

    private func refresh(initiatedBy initiating: GroupContext? = nil) async {
        _ = await refreshResult(initiatedBy: initiating)
    }

    private func refreshResult(initiatedBy initiating: GroupContext? = nil) async -> Bool {
        let started = initiating ?? currentContext()
        guard GroupReadGate.mayLaunch(initiating: started, current: currentContext(), cancelled: Task.isCancelled) else { return false }
        let muteToken = muteState.begin()
        let notifyToken = notifyState.begin()
        let start = GroupReadStart(context: started, sequence: readGate.begin(), muteToken: muteToken)
        defer { dismissStaleAlias() }
        do {
            let fresh = try await session.api.run(.messagesRead, ThreadIdInput(threadId: threadId))
            guard GroupReadGate.mayApplyData(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) else {
                if ChatRead.clearsStale(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) { clearConversation() }
                return false
            }
            if fresh != conversation {
                let kept = Conversation(thread: fresh.thread.keepingCapabilities(of: conversation?.thread), messages: fresh.messages)
                if kept != conversation { conversation = kept }
            }
            loadedContext = start.context
            readSucceeded = true
            if DirectChat.isOneToOne(fresh.thread) {
                threadEvents = try? await session.api.run(.messagesThreadEvents, ThreadEventsInput(threadId: threadId))
            } else if threadEvents != nil { threadEvents = nil }
            muteState.read(fresh.thread.muted, token: muteToken)
            notifyState.read(fresh.thread.notify, token: notifyToken)
            if failed != nil { failed = nil }
            return true
        } catch {
            if ChatRead.clearsStale(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) { clearConversation(); return false }
            if ChatRead.clearsOnDenial(error, start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) {
                session.handle(error)
                clearConversation()
                failed = error
                return false
            }
            guard GroupReadGate.mayReportError(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate, mute: muteState) else { return false }
            session.handle(error)
            readSucceeded = false
            if conversation == nil { failed = error }
            return false
        }
    }
}

private enum GroupSettingsPush: Hashable {
    case notifications
    case posting(GroupContext)
    case addPeople
    case report(GroupContext)
}

private struct GroupSettingsScreen: View {
    let threadId: String
    let thread: Conversation.Thread
    let membership: GroupMembership?
    @Binding var mute: MuteState
    @Binding var notify: NotifyState
    let accepted: Bool
    let live: @MainActor () -> Bool
    let context: @MainActor () -> GroupContext
    let recover: @MainActor (GroupContext) async -> Bool
    let reconcile: @MainActor (GroupContext) async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var machine = MuteMachine()
    @State private var fetched: GroupMembership?
    @State private var membershipFor: GroupContext?
    @State private var membershipFailed = false
    @State private var confirm: GroupConfirm?
    @State private var muteFlip = OptimisticToggle(shown: false)
    @State private var showFlip = OptimisticToggle(shown: false)
    @State private var pinned: Bool?
    @State private var pinWant: Bool?
    @State private var working = false
    @State private var mode: String?
    @State private var modeFor: GroupContext?
    @State private var deniedFor: GroupContext?
    @State private var authoritative: String?
    @State private var capable = false
    @State private var epoch = 0
    @State private var push: GroupSettingsPush?
    @State private var adultStore = AdultGroupSettingsStore()

    private struct ShowIntent: Equatable {
        let context: GroupContext
        let warning: Bool
    }

    private enum GroupConfirm {
        case showName(ShowIntent)
        case leave(GroupContext)
    }

    private var loadedMembership: GroupMembership? { membershipFor?.accepts(context()) == true ? fetched : nil }
    private var shownMode: String? { modeFor?.accepts(context()) == true ? (mode ?? thread.mode) : thread.mode }
    private var writesBusy: Bool { working || machine.activeID != nil }
    private var denied: Bool { deniedFor?.accepts(context()) == true }

    var body: some View {
        GroupSettingsShell(title: GroupChatCopy.settings, groupTitle: thread.title) { listBody }
    }

    private var listBody: some View {
        let setting = notify.value
        return List {
            if let pinned {
                // Pin tap records intent synchronously (async dispatch rides .task below):
                // a bare Task{} in this List-row action never fired on device (83w).
                Button { pinWant = !pinned } label: {
                    ChatMenuRowLabel(title: ThreadPinTop.label(pinned: pinned), systemImage: "pin")
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .epRow()
                .disabled(pinWant != nil)
                .accessibilityIdentifier("group.settings.pinTop")
                // Clear the intent only after the send completes: nil-ing first cancels this task mid-flight (83z).
                .task(id: pinWant) { if let want = pinWant { await togglePin(!want); pinWant = nil } }
            }
            if let setting, NotifyOptions.available(oneToOne: false, setting: setting) {
                Button { push = .notifications } label: {
                    LocalPushLabel { GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting)) }
                }
                .buttonStyle(.plain)
                .epRow()
                .accessibilityIdentifier("group.settings.notifications")
            }
            ForEach(GroupChat.settingsRows(thread, membership: loadedMembership, muted: mute.value), id: \.self) { row in
                if case .mute(let muted) = row, setting == nil {
                    HStack {
                        Text("Mute").font(.subheadline)
                        Spacer(minLength: 0)
                        SwitchButton(on: muteFlip.shown, action: { setMute(!muteFlip.shown) }, label: "Mute")
                            .accessibilityLabel("Mute")
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("group.settings.mute")
                    .onAppear { muteFlip.reseed(muted) }
                    .onChange(of: muted) { _, next in muteFlip.reseed(next) }
                }
            }
            if thread.coach == true, denied { recoveryRows }
            if thread.coach == false { memberRows }
            if GroupChat.isAdultGroup(thread) { AdultGroupSettingsMount(threadId: threadId, thread: thread, context: context, store: adultStore, openAddPeople: { push = .addPeople }) }
            if PostingGate.capable(canSetMode: GroupChat.canSetMode(thread), accepted: accepted), !denied { postingRow }
        }
        .overlay {
            if let item = confirm {
                EPConfirmCard(
                    title: confirmTitle,
                    message: confirmMessage(item),
                    actionLabel: confirmAction,
                    cardId: "group.confirm.card",
                    goId: "group.confirm.go",
                    backId: "group.confirm.back",
                    onAction: { Task { await go(item) }; confirm = nil },
                    onBack: {
                        if case .showName = item { showFlip.reseed(shownValue()) }
                        confirm = nil
                    }
                )
            }
        }
        .navigationDestination(item: $push) { destination($0) }
        .onChange(of: thread.mode, initial: true) { _, new in authoritative = new; mode = nil; modeFor = nil }
        .onChange(of: PostingGate.capable(canSetMode: GroupChat.canSetMode(thread), accepted: accepted), initial: true) { _, able in capable = able }
        .onChange(of: context()) { _, _ in clearIntents(); push = nil; mode = nil; modeFor = nil }
        .onChange(of: loadedMembership) { _, _ in clearIntents() }
        .task(id: context()) { await loadMembership() }
        .task(id: context()) { await loadPinned() }
    }

    // Conversation pin-to-top (server persists per-viewer order).
    private func loadPinned() async {
        let started = context()
        guard started.userId != nil else { return }
        guard let envelope = try? await session.api.run(.messagesReadPinned, ThreadIdInput(threadId: threadId)),
              !Task.isCancelled, started.accepts(context()) else { return }
        pinned = envelope.thread.pinned
    }

    private func togglePin(_ now: Bool) async {
        let started = context()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        if now {
            guard let result: UnpinThreadResult = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.messagesUnpinThread, PinThreadInput(threadId: threadId))
            }) else { return }
            guard started.accepts(context()) else { return }
            pinned = result.pinned
            toasts.success(GroupDetailsCopy.unpinned)
        } else {
            guard let result: PinThreadResult = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.messagesPinThread, PinThreadInput(threadId: threadId))
            }) else { return }
            guard started.accepts(context()) else { return }
            pinned = result.pinned
            toasts.success(GroupDetailsCopy.pinned)
        }
    }

    @ViewBuilder private var memberRows: some View {
        if let loaded = loadedMembership, !denied {
            if let shown = loaded.showName {
                HStack {
                        Text(GroupChatCopy.showName).font(.subheadline)
                        Spacer(minLength: 0)
                        SwitchButton(on: showFlip.shown, action: { flipShowName(!showFlip.shown, loaded) }, label: GroupChatCopy.showName)
                            .accessibilityLabel(GroupChatCopy.showName)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityIdentifier("group.settings.showName")
                    .onAppear { showFlip.reseed(shown) }
                    .onChange(of: shown) { _, next in showFlip.reseed(next) }
            }
            if GroupReport.canReport(loaded) {
                Button { push = .report(context()) } label: {
                    Text(GroupReportCopy.row).epText(.destructive).frame(maxWidth: .infinity, minHeight: 44)
                        .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.buttonRadius, style: .continuous).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: EmeraldPearl.Geometry.hairline))
                }
                .buttonStyle(.borderless)
                .accessibilityIdentifier("group.settings.report")
            }
            ForEach(Array(GroupChat.menu(thread, membership: loaded, muted: nil).enumerated()), id: \.offset) { _, item in
                if case .leave(let enabled, let note) = item {
                    Button(role: .destructive) { if enabled { confirm = .leave(context()) } } label: {
                        Text(GroupChat.isAdultGroup(thread) ? AdultGroupCopy.leaveGroup : GroupChatCopy.leave).foregroundStyle(SagePaint.destructive).epText(.destructive).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("group.settings.leave")
                    if let note { Text(note).font(.footnote).epText(.secondary).epRow().accessibilityIdentifier("group.settings.leaveNote") }
                }
            }
        } else if membershipFailed {
            VStack(alignment: .leading, spacing: 8) {
                Text(GroupChatCopy.membershipFailed).epText(.secondary)
                Button(GroupChatCopy.tryAgain) { membershipFailed = false; Task { await loadMembership() } }
            }
            .frame(minHeight: 44)
            .epRow()
            .accessibilityIdentifier("group.settings.membershipFailed")
        } else {
            ProgressView().frame(maxWidth: .infinity, minHeight: 44).epRow().accessibilityIdentifier("group.settings.loading")
        }
    }

    @ViewBuilder private var recoveryRows: some View {
        if membershipFailed {
            VStack(alignment: .leading, spacing: 8) {
                Text(GroupChatCopy.membershipFailed).epText(.secondary)
                Button(GroupChatCopy.tryAgain) { membershipFailed = false; Task { await loadMembership() } }
            }
            .frame(minHeight: 44)
            .epRow()
            .accessibilityIdentifier("group.settings.recoveryFailed")
        } else {
            ProgressView().frame(maxWidth: .infinity, minHeight: 44).epRow().accessibilityIdentifier("group.settings.recovering")
        }
    }

    private var postingRow: some View {
        Button { push = .posting(context()) } label: {
            LocalPushLabel { GroupSettingsRowLabel(title: GroupChatCopy.whoCanSend, summary: shownMode.map { GroupChatCopy.postingValue($0) }) }
        }
        .buttonStyle(.plain)
        .epRow()
        .accessibilityIdentifier("group.settings.posting")
    }

    @ViewBuilder private func destination(_ push: GroupSettingsPush) -> some View {
        switch push {
        case .notifications:
            NotificationsScreen(threadId: threadId, notify: $notify, mute: $mute, context: context, reconcile: reconcile)
        case .posting(let opened):
            PostingScreen(opened: opened, authoritative: $authoritative, capable: $capable, mode: $mode, modeFor: $modeFor, deniedFor: $deniedFor, working: $working, machine: $machine, live: live, context: context) { value, intended in
                await setMode(value, intended: intended)
            }
        case .addPeople:
            if let screen = adultStore.addPeopleScreen(session: session, threadId: threadId, thread: thread, context: context) { screen }
        case .report(let opened):
            GroupReportScreen(threadId: threadId, opened: opened, context: context, lost: { await loadMembership() })
        }
    }

    private func clearIntents() {
        confirm = nil
    }

    private var confirmTitle: String {
        if case .showName = confirm { return GroupChatCopy.showNameConfirmTitle }
        return GroupChatCopy.leaveConfirmTitle
    }

    private var confirmAction: String {
        if case .showName = confirm { return GroupChatCopy.showNameConfirmButton }
        return GroupChatCopy.leaveConfirmButton
    }

    private func confirmMessage(_ item: GroupConfirm) -> String {
        switch item {
        case .showName(let intent): return GroupChatCopy.showNameConfirmText(parentWarning: intent.warning)
        case .leave: return GroupChat.isAdultGroup(thread) ? AdultGroupAdminCopy.leaveMessage(isAdmin: thread.admin == true) : GroupChatCopy.leaveConfirmMessage
        }
    }

    private func shownValue() -> Bool { loadedMembership?.showName ?? false }

    private func go(_ item: GroupConfirm) async {
        switch item {
        case .showName(let intent):
            guard showFlip.begin(want: true) else { return }
            let ok = await setShowName(true, intended: intent.context, warning: intent.warning)
            showFlip.resolve(ok: ok, want: true)
        case .leave(let intended): await leave(intended: intended)
        }
    }

    private func setMute(_ wanted: Bool) {
        guard muteFlip.begin(want: wanted) else { return }
        Task {
            do throws(APIError) {
                let result = try await session.api.run(.messagesMute, ThreadMuteInput(threadId: threadId, muted: wanted))
                mute.applied(result.muted)
                session.dataChanged()
                muteFlip.resolve(ok: true, want: wanted)
            } catch {
                muteFlip.resolve(ok: false, want: wanted)
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func flipShowName(_ wanted: Bool, _ loaded: GroupMembership) {
        let tapped = context()
        guard tapped.userId != nil, !working, GroupChat.canDispatchShowName(wanted, membership: loaded) else { return }
        switch GroupChat.showNameChange(loaded) {
        case .confirmThenShow:
            postShowName(wanted, intended: tapped)
        case .hideNow:
            postShowName(wanted, intended: tapped)
        case .unavailable:
            break
        }
    }

    private func postShowName(_ show: Bool, intended: GroupContext, warning: Bool? = nil) {
        guard showFlip.begin(want: show) else { return }
        Task {
            let ok = await setShowName(show, intended: intended, warning: warning)
            showFlip.resolve(ok: ok, want: show)
        }
    }

    private func loadMembership() async {
        let started = context()
        let startedEpoch = epoch
        guard started.userId != nil else { return }
        do throws(APIError) {
            let fresh = try await session.api.run(.messagesMembers, ThreadIdInput(threadId: threadId))
            guard !Task.isCancelled, started.accepts(context()), startedEpoch == epoch else { return }
            let recovering = deniedFor?.accepts(started) == true
            fetched = fresh
            membershipFor = started
            membershipFailed = false
            if recovering {
                let accepted = await recover(started)
                guard !Task.isCancelled, started.accepts(context()), startedEpoch == epoch else { return }
                guard accepted else { membershipFailed = true; return }
            }
            deniedFor = nil
        } catch {
            guard !Task.isCancelled, started.accepts(context()), startedEpoch == epoch else { return }
            if error.isUnauthorized { session.handle(error); return }
            if GroupChat.isDenial(error) { clearMembership() }
            if loadedMembership == nil { membershipFailed = true }
        }
    }

    private func clearMembership() {
        fetched = nil
        membershipFor = nil
        membershipFailed = true
        deniedFor = context()
        epoch += 1
        mode = nil
        modeFor = nil
        clearIntents()
    }

    private func dispatch<T>(_ intended: GroupContext, _ action: @MainActor () async throws(APIError) -> T) async -> T? {
        do throws(APIError) {
            let result = try await action()
            guard !Task.isCancelled, intended.accepts(context()) else { return nil }
            session.dataChanged()
            return result
        } catch {
            guard !Task.isCancelled, intended.accepts(context()) else { return nil }
            session.handle(error)
            if GroupChat.isDenial(error) { clearMembership() } else { toasts.error(error) }
            return nil
        }
    }

    private func setShowName(_ show: Bool, intended: GroupContext, warning: Bool? = nil) async -> Bool {
        guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchShowName(show, confirmedWarning: warning, membership: loadedMembership) else {
            if intended.accepts(context()) { toasts.warn(GroupChatCopy.notApplied) }
            return false
        }
        working = true
        defer { working = false }
        guard await dispatch(intended, { () async throws(APIError) in try await session.api.run(.messagesSetShowName, ShowNameInput(threadId: threadId, show: show)) }) != nil else { return false }
        guard !Task.isCancelled, intended.accepts(context()) else { return false }
        toasts.success(GroupChatCopy.saved)
        await loadMembership()
        return true
    }

    private func leave(intended: GroupContext) async {
        guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchLeave(thread, membership: loadedMembership) else { return }
        working = true
        defer { working = false }
        guard await dispatch(intended, { () async throws(APIError) in try await session.api.run(.messagesLeave, ThreadIdInput(threadId: threadId)) }) != nil else { return }
        guard !Task.isCancelled, intended.accepts(context()) else { return }
        toasts.success(GroupChatCopy.left)
        navigator.open(.messages, isProvider: session.account?.isProvider ?? false)
    }

    private func setMode(_ value: String, intended: GroupContext) async {
        guard intended.userId != nil, intended.accepts(context()), live(), !denied, !writesBusy, GroupChat.canDispatchMode(thread, value: value, shown: shownMode) else { return }
        working = true
        defer { working = false }
        guard let result = await dispatch(intended, { () async throws(APIError) in try await session.api.run(.messagesSetMode, ThreadModeInput(threadId: threadId, mode: value)) }) else { return }
        guard !Task.isCancelled, intended.accepts(context()) else { return }
        mode = result.mode
        modeFor = intended
        toasts.success(GroupChatCopy.saved)
        await reconcile(intended)
    }

}
private struct PostingScreen: View {
    let opened: GroupContext
    @Binding var authoritative: String?
    @Binding var capable: Bool
    @Binding var mode: String?
    @Binding var modeFor: GroupContext?
    @Binding var deniedFor: GroupContext?
    @Binding var working: Bool
    @Binding var machine: MuteMachine
    let live: @MainActor () -> Bool
    let context: @MainActor () -> GroupContext
    let choose: @MainActor (String, GroupContext) async -> Void
    @Environment(\.dismiss) private var dismiss

    private var denied: Bool { deniedFor?.accepts(context()) == true }
    private var shown: String? { PostingGate.shown(authoritative: authoritative, override: mode, overrideContext: modeFor, current: context()) }
    private var busy: Bool { working || machine.activeID != nil }
    private var allowed: Bool { PostingGate.allowed(opened: opened, current: context(), capable: capable && live(), denied: denied) }

    var body: some View {
        GroupSettingsShell(title: GroupChatCopy.whoCanSend, groupTitle: nil) { listBody }
    }

    private var listBody: some View {
        List {
            if allowed {
                Section {
                    ForEach([("chat", GroupChatCopy.everyone), ("announcement", GroupChatCopy.onlyMe)], id: \.0) { value, title in
                        Button { tap(value) } label: {
                            GroupChoiceLightLabel(title: title, selected: shown == value, hasChoice: true)
                        }
                        .buttonStyle(.plain)
                        .modifier(GroupChoiceRowLook(selected: shown == value))
                        .disabled(busy)
                        .accessibilityIdentifier("group.settings.mode.\(value)")
                        .accessibilityAddTraits(shown == value ? .isSelected : [])
                    }
                }
            }
        }
        .onAppear { if !allowed { dismiss() } }
        .onChange(of: allowed) { _, stillAllowed in if !stillAllowed { dismiss() } }
    }

    private func mayDispatch(_ value: String) -> Bool {
        PostingGate.mayDispatch(value: value, shown: shown, opened: opened, current: context(), capable: capable && live(), denied: denied, busy: busy)
    }

    private func tap(_ value: String) {
        guard mayDispatch(value) else { return }
        Task { @MainActor in
            guard mayDispatch(value) else { return }
            await choose(value, opened)
        }
    }
}

struct NotificationsScreen: View {
    let threadId: String
    @Binding var notify: NotifyState
    @Binding var mute: MuteState
    let context: @MainActor () -> GroupContext
    let reconcile: @MainActor (GroupContext) async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var choosingMute = false
    @State private var pending = false

    var body: some View {
        GroupSettingsShell(title: NotifyCopy.title, groupTitle: nil) { listBody }
    }

    private var listBody: some View {
        List {
            if let setting = notify.value {
                optionsCard(NotifyOptions.tierRows(setting))
                if choosingMute || setting.tier == .mute {
                    Section {
                        optionsCard(NotifyOptions.muteRows(setting))
                    } header: { SageCopy {
                        Text(NotifyCopy.mute).epText(.secondary)
                    } }
                }
            }
        }
        .onAppear { choosingMute = notify.value?.tier == .mute }
    }

    private func optionsCard(_ options: [NotifyOption]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(options.enumerated()), id: \.element.id) { index, option in
                optionRow(option)
                if index < options.count - 1 {
                    Rectangle().fill(EP.hairline).frame(height: 1).accessibilityHidden(true)
                }
            }
        }
        .background(EP.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
        .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    private func optionRow(_ option: NotifyOption) -> some View {
        Button { select(option) } label: {
            GroupChoiceLightLabel(title: option.label, selected: option.selected, hasChoice: option.choice != nil)
        }
        .buttonStyle(.plain)
        .background(option.selected ? EP.tintMint : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .modifier(GroupChoiceRowLook(selected: option.selected))
        .disabled(pending)
        .accessibilityIdentifier("group.notify.\(option.id)")
        .accessibilityAddTraits(option.selected ? .isSelected : [])
    }

    private func select(_ option: NotifyOption) {
        guard let choice = option.choice else {
            choosingMute.toggle()
            return
        }
        guard !option.selected, !pending else { return }
        pending = true
        let started = context()
        Task { await apply(choice, started: started) }
    }

    private func apply(_ choice: NotifyChoice, started: GroupContext) async {
        defer { pending = false }
        do throws(APIError) {
            let result = try await session.api.run(.messagesNotify, NotifyInput(threadId: threadId, choice: choice))
            guard started.accepts(context(), cancelled: Task.isCancelled) else { return }
            notify.applied(result)
            mute.applied(NotifyOptions.mutedFlag(after: result))
            choosingMute = result.tier == .mute
            toasts.success(NotifyCopy.saved)
            session.dataChanged()
            await reconcile(started)
        } catch {
            guard started.accepts(context(), cancelled: Task.isCancelled) else { return }
            session.handle(error)
            toasts.error(error)
        }
    }
}


private struct PinDropDelegate: DropDelegate {
    let threadId: String
    let onDrop: (String, String) -> Void

    func performDrop(info: DropInfo) -> Bool {
        guard let provider = info.itemProviders(for: [.text]).first,
              provider.canLoadObject(ofClass: NSString.self) else { return false }
        _ = provider.loadObject(ofClass: NSString.self) { value, _ in
            guard let dragged = value as? String, dragged != threadId else { return }
            DispatchQueue.main.async { onDrop(dragged, threadId) }
        }
        return true
    }
}

private struct ChatMenuRowLabel: View {
    let title: String
    let systemImage: String
    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: systemImage).frame(width: 16)
            Text(title)
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }
}


private struct DirectMenuButton: View {
    let openSearch: () -> Void
    let openSettings: () -> Void
    var removeDate: (() -> Void)? = nil
    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            Image(systemName: "ellipsis")
                .font(.body.weight(.semibold))
                .foregroundStyle(EP.green)
                .frame(width: 42, height: 42)
                .background(EP.white, in: Circle())
                .contentShape(Circle())
        }
            .buttonStyle(.plain)
            .accessibilityLabel("More").accessibilityIdentifier("direct.menu")
            .popover(isPresented: $open) {
                VStack(spacing: 0) {
                    Button { open = false; openSearch() } label: {
                        ChatMenuRowLabel(title: ChatSearchCopy.menu, systemImage: "magnifyingglass")
                    }
                    .accessibilityIdentifier("direct.menu.search")
                    Button { open = false; openSettings() } label: {
                        ChatMenuRowLabel(title: GroupChatCopy.settings, systemImage: "gearshape")
                    }
                    .accessibilityIdentifier("direct.menu.settings")
                    if let removeDate {
                        Button { open = false; removeDate() } label: {
                            ChatMenuRowLabel(title: ThreadDateCopy.removeItem, systemImage: "eye.slash")
                        }
                        .accessibilityIdentifier("direct.menu.remove-date")
                    }
                }
                .padding(.horizontal, 16).frame(minWidth: 220)
                .foregroundStyle(EP.ink)
                .tint(EP.green)
                .presentationBackground(EP.white)
                .environment(\.colorScheme, .light)
                .presentationCompactAdaptation(.popover)
            }
    }
}

struct EPConfirmCard: View {
    let title: String
    let message: String?
    let actionLabel: String
    let cardId: String
    let goId: String
    let backId: String
    let onAction: () -> Void
    let onBack: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.4).ignoresSafeArea()
                .onTapGesture { onBack() }
                .accessibilityIdentifier("\(cardId).dim")
            VStack(spacing: 0) {
                Text(title)
                    .font(.system(size: 20, weight: .bold))
                    .foregroundStyle(EP.ink)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 16)
                    .background(EP.headerMint)
                    .accessibilityIdentifier("\(cardId).title")
                VStack(spacing: 0) {
                    if let message {
                        Text(message)
                            .font(.system(size: 14))
                            .foregroundStyle(SagePaint.secondaryText)
                            .multilineTextAlignment(.center)
                            .padding(.top, 8)
                    }
                    Button { onAction() } label: {
                        Text(actionLabel)
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(EP.red)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(EP.red, lineWidth: 1))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 16)
                    .accessibilityIdentifier(goId)
                    Button { onBack() } label: {
                        Text("Back")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(EP.green)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(EP.green, lineWidth: 1))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .padding(.top, 20)
                    .accessibilityIdentifier(backId)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 14))
            .padding(.horizontal, 24)
            .accessibilityIdentifier(cardId)
        }
    }
}

private struct DirectSettingsScreen: View {
    let threadId: String
    let thread: Conversation.Thread
    let messages: [ChatMessage]
    @Binding var mute: MuteState
    let reconcile: @MainActor (GroupContext) async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(Toasts.self) private var toasts
    @State private var actions = DirectActionMachine()
    @State private var asking: DirectAction?
    @State private var reportReason: DirectReportReason?
    @State private var reportEvidence: [String] = []
    @State private var reportPush = false
    @State private var muteFlip = OptimisticToggle(shown: false)
    @State private var pinned: Bool?
    @State private var pinWant: Bool?
    @Environment(\.dismiss) private var dismiss

    private var available: [DirectAction] { DirectChat.actions(thread) }

    private var confirmName: String { DirectChat.settingsSubtitle(thread) ?? thread.title }

    private var peerFirst: String {
        confirmName.split(separator: " ").first.map(String.init) ?? confirmName
    }

    private var contextValid: Bool { DirectActionGate.contextValid(userId: liveContext().userId) }

    var body: some View {
        let actionTaskID = actions.activeID
        return VStack(spacing: 0) {
            EPPageHeader(title: GroupChatCopy.settings, back: { dismiss() }, subtitle: confirmName, titleSize: 28, titleWeight: .bold)
            List {
            if let pinned {
                // Same sync-intent pattern as group settings (bare Task{} actions stay out of List rows).
                Button { pinWant = !pinned } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "pin").font(.system(size: 20)).foregroundStyle(EP.ink).frame(width: 22)
                        Text(ThreadPinTop.label(pinned: pinned)).font(.system(size: 15, weight: .semibold))
                    }
                    .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                .disabled(pinWant != nil)
                .accessibilityIdentifier("direct.settings.pinTop")
                // Clear the intent only after the send completes: nil-ing first cancels this task mid-flight (83z).
                .task(id: pinWant) { if let want = pinWant { await togglePin(!want); pinWant = nil } }
            }
            ForEach(DirectChat.settingsRows(thread, muted: mute.value), id: \.self) { row in
                if case .mute(let muted) = row {
                    HStack(spacing: 14) {
                        Image(systemName: muted ? "bell.slash.fill" : "bell").font(.system(size: 20)).foregroundStyle(EP.ink).frame(width: 22)
                        Text("Mute").font(.system(size: 15, weight: .semibold))
                        Spacer(minLength: 0)
                        SwitchButton(on: muteFlip.shown, action: { setMute(!muteFlip.shown) }, label: "Mute")
                            .accessibilityLabel("Mute")
                    }
                    .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                    .accessibilityIdentifier("direct.settings.mute")
                    .onAppear { muteFlip.reseed(muted) }
                    .onChange(of: muted) { _, next in muteFlip.reseed(next) }
                }
            }
            ForEach(available, id: \.self) { action in
                Button(role: action == .unblock ? nil : .destructive) { startAction(action) } label: {
                    HStack(spacing: 14) {
                        Image(systemName: action == .report ? "flag" : "slash.circle").font(.system(size: 20)).foregroundStyle(EP.red).frame(width: 22)
                        Text(DirectActionCopy.label(action))
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(EP.red)
                    }
                    .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
                }
                .buttonStyle(.borderless)
                .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
                .accessibilityIdentifier("direct.settings.\(action.rawValue)")
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .overlay {
            if let asking, let title = DirectActionCopy.title(asking, name: confirmName) {
                EPConfirmCard(
                    title: title,
                    message: DirectChat.role(thread).flatMap { DirectActionCopy.message(asking, name: confirmName, role: $0) },
                    actionLabel: DirectActionCopy.label(asking),
                    cardId: "direct.confirm.card",
                    goId: "direct.confirm.go",
                    backId: "direct.confirm.back",
                    onAction: { answer(true) },
                    onBack: { reportReason = nil; answer(false) }
                )
            }
        }
        .navigationDestination(isPresented: $reportPush) {
            ReportReasonScreen(messages: messages, peerFirst: peerFirst, confirmed: { reason, evidence in
                reportReason = reason
                reportEvidence = evidence
                reportPush = false
                if actions.confirming == nil {
                    actions.reset()
                    _ = actions.tap(.report, available: available, context: liveContext())
                }
                _ = actions.confirm(true, available: available, current: liveContext())
            })
        }
        .task(id: actionTaskID) { await runAction(actionTaskID) }
        .task(id: DirectChat.role(thread) == nil) { if DirectChat.role(thread) == nil { await reconcile(liveContext()) } }
        .task(id: contextValid) { if !contextValid { await session.reload() } }
        .task { await loadPinned() }

        .onDisappear { actions.reset(); asking = nil }
        }
    }

    private func setMute(_ wanted: Bool) {
        if !contextValid {
            Task { await session.reload() }
            return
        }
        guard muteFlip.begin(want: wanted) else { return }
        Task {
            do throws(APIError) {
                let result = try await session.api.run(.messagesMute, ThreadMuteInput(threadId: threadId, muted: wanted))
                mute.applied(result.muted)
                session.dataChanged()
                muteFlip.resolve(ok: true, want: wanted)
            } catch {
                muteFlip.resolve(ok: false, want: wanted)
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func liveContext() -> GroupContext {
        GroupContext.live(userId: session.account?.userId, threadId: threadId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
    }

    // Conversation pin-to-top (server persists per-viewer order).
    private func loadPinned() async {
        let started = liveContext()
        guard started.userId != nil else { return }
        guard let envelope = try? await session.api.run(.messagesReadPinned, ThreadIdInput(threadId: threadId)),
              !Task.isCancelled, started.accepts(liveContext()) else { return }
        pinned = envelope.thread.pinned
    }

    private func togglePin(_ now: Bool) async {
        let started = liveContext()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        if now {
            guard let result: UnpinThreadResult = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.messagesUnpinThread, PinThreadInput(threadId: threadId))
            }) else { return }
            guard started.accepts(liveContext()) else { return }
            pinned = result.pinned
            toasts.success(GroupDetailsCopy.unpinned)
            await reconcile(started)
        } else {
            guard let result: PinThreadResult = await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.messagesPinThread, PinThreadInput(threadId: threadId))
            }) else { return }
            guard started.accepts(liveContext()) else { return }
            pinned = result.pinned
            toasts.success(GroupDetailsCopy.pinned)
            await reconcile(started)
        }
    }

    private func startAction(_ action: DirectAction) {
        guard !muteFlip.busy, !actions.busy || (actions.confirming != nil && asking == nil) else { return }
        if actions.confirming != nil && asking == nil { actions.reset() }
        switch actions.tap(action, available: available, context: liveContext(), muteBusy: muteFlip.busy) {
        case .confirm(let wanted):
            if wanted == .report { reportPush = true } else { asking = wanted }
        case .run: break
        case .none:
            toasts.warn("That didn’t go through — please try again.")
            Task { await session.reload() }
        }
    }

    private func answer(_ accepted: Bool) {
        if !accepted { reportReason = nil }
        asking = nil
        _ = actions.confirm(accepted, available: available, current: liveContext())
    }

    private func runAction(_ id: Int?) async {
        guard let id else { return }
        guard let dispatch = actions.begin(id: id, available: available, current: liveContext(), cancelled: Task.isCancelled) else { return }
        let started = dispatch.context
        do throws(APIError) {
            switch dispatch.action {
            case .block: _ = try await session.api.run(.messagesBlock, ThreadActionInput(threadId: threadId))
            case .unblock: _ = try await session.api.run(.messagesUnblock, ThreadActionInput(threadId: threadId))
            case .report:
                if capabilities.enabled(.reportV3) {
                    _ = try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId, reason: reportReason?.wireValue, evidenceMessageIds: reportEvidence.isEmpty ? nil : Array(reportEvidence.prefix(20))))
                } else {
                    _ = try await session.api.run(.messagesReport, ThreadActionInput(threadId: threadId, reason: reportReason?.rawValue))
                }
            }
            guard started.accepts(liveContext(), cancelled: Task.isCancelled) else { actions.cancelled(id: id); return }
            _ = actions.succeeded(id: id)
            if dispatch.action == .report { reportReason = nil; reportEvidence = [] }
            toasts.success(DirectActionCopy.done(dispatch.action))
            session.dataChanged()
            await reconcile(started)
            actions.refreshed(id: id)
        } catch {
            guard started.accepts(liveContext(), cancelled: Task.isCancelled) else { actions.cancelled(id: id); return }
            _ = actions.failed(id: id)
            session.handle(error)
            toasts.error(error)
            await reconcile(started)
            actions.refreshed(id: id)
        }
    }

}
private struct ReportReasonScreen: View {
    let messages: [ChatMessage]
    let peerFirst: String
    let confirmed: (DirectReportReason, [String]) -> Void
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(\.dismiss) private var dismiss
    @State private var pending: DirectReportReason?
    @State private var selecting: DirectReportReason?

    var body: some View {
        VStack(spacing: 0) {
        EPPageHeader(title: DirectActionCopy.label(.report), back: { dismiss() }, titleSize: 28, titleWeight: .bold)
        List(DirectReportReason.allCases, id: \.self) { reason in
            Button {
                if capabilities.enabled(.reportV3) { selecting = reason } else { pending = reason }
            } label: {
                HStack {
                    Text(reason.rawValue).font(.system(size: 15)).foregroundStyle(EP.ink)
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
            }
            .accessibilityIdentifier("direct.report.reason.\(reason)")
        }
        .listStyle(.plain)
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("direct.report.reasons")
        }
        .alert("Send report?", isPresented: Binding(get: { pending != nil }, set: { if !$0 { pending = nil } })) {
            Button("Report", role: .destructive) {
                if let reason = pending {
                    pending = nil
                    confirmed(reason, [])
                }
            }
            Button("Back", role: .cancel) { pending = nil }
        } message: {
            Text("We’ll take a look.")
        }
        .navigationDestination(isPresented: Binding(get: { selecting != nil }, set: { if !$0 { selecting = nil } })) {
            if let reason = selecting {
                ReportSelectMessagesScreen(reason: reason, messages: messages, peerFirst: peerFirst) { ids in
                    selecting = nil
                    confirmed(reason, ids)
                }
            }
        }
    }
}

private struct ReportSelectMessagesScreen: View {
    let reason: DirectReportReason
    let messages: [ChatMessage]
    let peerFirst: String
    let onSend: ([String]) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var picked: [String] = []
    @State private var confirming = false

    private var candidates: [ChatMessage] { messages.filter { $0.kind != "system" && $0.updateAction == nil && $0.secondAction == nil } }
    private var peerPicked: Int { candidates.filter { !$0.mine && picked.contains($0.id) }.count }
    private var ready: Bool { peerPicked >= 1 }
    private var full: Bool { picked.count >= 20 }

    var body: some View {
        VStack(spacing: 0) {
            EPPageHeader(title: "Select messages", back: { dismiss() }, titleSize: 28, titleWeight: .bold)
            Text("Select the messages to include in your report.")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .accessibilityIdentifier("direct.reportV3.intro")
            Text(ready ? "\(picked.count) selected" + (full ? " · 20 is the most you can include" : "") : "Select at least one message from \(peerFirst).")
                .font(.footnote)
                .foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity, alignment: .center)
                .padding(.horizontal, 16)
                .accessibilityIdentifier("direct.reportV3.helper")
            List {
                ForEach(candidates) { message in
                let on = picked.contains(message.id)
                Button {
                    if on { picked.removeAll { $0 == message.id } }
                    else if picked.count < 20 { picked.append(message.id) }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: on ? "checkmark.square.fill" : "square")
                            .font(.system(size: 22))
                            .foregroundStyle(on ? EP.green : SagePaint.secondaryText)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(message.mine ? "You" : message.senderName).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            Text(message.displayString).font(.system(size: 15)).foregroundStyle(EP.ink).lineLimit(2)
                            Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: Calendar.current)).font(.system(size: 11)).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
                .buttonStyle(.plain)
                .disabled(full && !on)
                .accessibilityIdentifier("direct.reportV3.message.\(message.id)")
                }
            }
            .listStyle(.plain)
            Button { confirming = true } label: {
                Text("Send report")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color.white)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(ready ? EP.green : Color(.systemGray4), in: RoundedRectangle(cornerRadius: 12))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(16)
                .disabled(!ready)
                .accessibilityIdentifier("direct.reportV3.send")
        }
        .toolbar(.hidden, for: .navigationBar)
        .overlay {
            if confirming {
                EPConfirmCard(
                    title: "Send report?",
                    message: "You and \(peerFirst) won’t be able to message, book or invite each other. We’ll review your report.",
                    actionLabel: "Send report",
                    cardId: "direct.reportV3.card",
                    goId: "direct.reportV3.go",
                    backId: "direct.reportV3.back",
                    onAction: {
                        confirming = false
                        onSend(picked)
                    },
                    onBack: { confirming = false }
                )
            }
        }
    }
}

private struct DirectTitleView: View {
    let identity: DirectChat.Identity

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(identity.name).font(.system(size: 18, weight: .bold)).foregroundStyle(EP.text(.primary, on: .green)).lineLimit(1).truncationMode(.tail)
            if let handle = identity.handle {
                Text(handle).font(.caption).foregroundStyle(EP.text(.secondary, on: .green)).lineLimit(1).truncationMode(.tail).accessibilityIdentifier("conversation.handle")
            }
        }
        .fixedSize(horizontal: true, vertical: false)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("conversation.identity")
    }
}

private struct GroupTitleView: View {
    let header: GroupHeader

    static func datedTitle(_ title: String) -> Bool {
        guard let range = title.range(of: " · ", options: .backwards) else { return false }
        let parts = title[range.upperBound...].split(separator: " ")
        guard parts.count == 3, parts[2].allSatisfy(\.isNumber) else { return false }
        let days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        return days.contains(String(parts[0])) && months.contains(String(parts[1]))
    }

    var body: some View {
        VStack(spacing: 1) {
            Text(header.title).font(.headline).foregroundStyle(EP.text(.primary, on: .green)).lineLimit(1).truncationMode(Self.datedTitle(header.title) ? .middle : .tail)
            if let subtitle = header.subtitle {
                Text(subtitle).font(.caption).foregroundStyle(EP.text(.secondary, on: .green)).lineLimit(1).truncationMode(.head).accessibilityIdentifier("group.subtitle")
            }
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("group.title")
    }
}

extension Notification.Name {
    static let vvChatBlankTap = Notification.Name("vv.chatBlankTap")
    static let vvRevealLatest = Notification.Name("vv.revealLatest")
}

private struct MessageComposer: View, Equatable {
    let threadId: String
    let group: Bool
    let liveContext: @MainActor () -> GroupContext
    let sent: @MainActor () async -> Void
    var canInvite = false
    var people: [ThreadPerson] = []
    var onInvitePlayers: (([String]) -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft = MentionDraft()
    @State private var sending = false
    @State private var focusRequest = 0
    @State private var selection: NSRange?
    @State private var requestedSelection: NSRange?
    @State private var roster: [MentionMember]?
    @State private var rosterContext: GroupContext?
    @State private var mentionInvalid = false
    @State private var tray: TrayPanel?

    nonisolated static func == (lhs: MessageComposer, rhs: MessageComposer) -> Bool { lhs.threadId == rhs.threadId && lhs.group == rhs.group && lhs.canInvite == rhs.canInvite }

    private var context: GroupContext { liveContext() }

    private var query: MentionDraft.Query? {
        guard group, !sending, let caret else { return nil }
        return draft.query(at: caret)
    }

    private var caret: Int? {
        if let selection { return selection.length == 0 ? selection.location : NSMaxRange(selection) }
        if !draft.text.isEmpty { return draft.text.utf16.count }
        return nil
    }

    var body: some View {
        let active = query
        let rosterRequest: GroupContext? = active == nil ? nil : context
        let textBinding = Binding<String>(get: { draft.text }, set: { next in
            if !next.utf16.elementsEqual(draft.text.utf16) { draft.replaceUnverified(with: next) }
        })
        let editHandler: ((NSRange?, String?, String) -> Void)? = group ? { applyEdit($0, $1, $2) } : nil
        let selectionHandler: ((NSRange?) -> Void)? = group ? { selectionChanged($0) } : nil
        VStack(spacing: 0) {
            if let active { picker(active) }
            if mentionInvalid || draft.unverified {
                Text(draft.unverified ? "Replace the draft to remove unverified mentions." : "That person can’t be mentioned.")
                    .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal).padding(.top, 6)
                    .accessibilityIdentifier("conversation.mentionInvalid")
            }
            HStack(alignment: .bottom, spacing: 8) {
                Button {
                    if tray != nil { tray = nil } else { tray = .tiles; revealLatest() }
                } label: {
                    Text("+")
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(Color(hex: 0x4F7463))
                        .frame(width: 44, height: 44)
                        .background(Circle().fill(Color(hex: 0xE8EFEB)))
                }
                .accessibilityIdentifier("conversation.invitePlus")
                MultilineField(label: "Message", placeholder: "Message", text: textBinding, lines: 1...5, doneBar: true, identifier: "conversation.composer", focusRequest: focusRequest,
                requestedSelection: requestedSelection, onTextEdit: editHandler,
                onSelection: selectionHandler, placeholderColor: UIColor(EP.readable),
                onSend: { submit() }, onFocus: { tray = nil; revealLatest() },
                onFocusedTap: { tray = nil; revealLatest() })
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .chatFieldLook()
                Button {
                    submit()
                } label: {
                    Text("Send")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.white)
                        .frame(width: 56, height: 44)
                        .background(EP.green, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                    .disabled(sending || draft.unverified)
                    .accessibilityLabel("Send")
            }
            .padding(.horizontal).padding(.vertical, 8)
            .chatComposerBarLook()
            if let trayPanel = tray {
                ChatPlusTray(panel: Binding(get: { trayPanel }, set: { tray = $0 }), people: people, canInvite: canInvite,
                             onInvitePlayers: { onInvitePlayers?($0); tray = nil },
                             onSendLocation: { sendLocation($0) }, onSendContact: { sendContact($0) })
            }
        }
        .task(id: rosterRequest) { await loadRoster(rosterRequest) }
        .onReceive(NotificationCenter.default.publisher(for: .vvChatBlankTap)) { _ in tray = nil }
        .onKeyPress(.escape) {
            tray = nil
            endEditingThen({})
            return .handled
        }
    }

    private func submit() {
        requestedSelection = nil
        send()
    }

    private func revealLatest() {
        NotificationCenter.default.post(name: .vvRevealLatest, object: threadId)
    }

    private func sendLocation(_ court: Court) {
        guard let lat = court.latitude, let lng = court.longitude else { return }
        let body = court.name.isEmpty ? "Shared location" : court.name
        let input = SendMessageInput(threadId: threadId, body: body, location: SharedLocation(lat: lat, lng: lng, label: court.name.isEmpty ? nil : court.name))
        tray = nil
        Task {
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesSend, input) }) != nil {
                await sent()
            }
        }
    }

    private func sendContact(_ contact: ChatContact) {
        let payload: SharedContact
        if let playerId = contact.target.playerId { payload = SharedContact(playerId: playerId, name: contact.label) }
        else if let providerId = contact.target.providerId { payload = SharedContact(providerId: providerId, name: contact.label) }
        else { return }
        let input = SendMessageInput(threadId: threadId, body: contact.label.isEmpty ? "Shared contact" : contact.label, contact: payload)
        tray = nil
        Task {
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesSend, input) }) != nil {
                await sent()
            }
        }
    }

    @ViewBuilder
    private func picker(_ active: MentionDraft.Query) -> some View {
        if rosterContext?.accepts(context) == true, let roster {
            let members = roster.filter { MentionDraft.matches(label: $0.label, query: active.text) }
            if members.isEmpty {
                Text("No matching members.").foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading).padding()
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(members, id: \.mention) { member in
                            Button { choose(member, active: active) } label: {
                                HStack(spacing: 12) {
                                    Avatar(name: member.label, photoUrl: member.photoUrl, size: 32).accessibilityHidden(true)
                                    Text(member.label)
                                }
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .padding(.horizontal).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .frame(height: min(CGFloat(members.count) * 44, 220))
                .accessibilityIdentifier("conversation.mentionPicker")
            }
        } else {
            ProgressView().frame(maxWidth: .infinity, minHeight: 44)
        }
    }

    private func selectionChanged(_ selected: NSRange?) {
        selection = selected
        if query == nil && draft.text.isEmpty { roster = nil; rosterContext = nil }
    }

    private func applyEdit(_ range: NSRange?, _ replacement: String?, _ result: String) {
        if let range, let replacement { draft.edit(range: range, replacement: replacement, result: result) }
        else { draft.replaceUnverified(with: result) }
        mentionInvalid = false
    }

    private func choose(_ member: MentionMember, active: MentionDraft.Query) {
        guard rosterContext?.accepts(context) == true, let ref = member.mention, let caret, query == active else { return }
        let refs = draft.refs
        guard refs.count < MentionDraft.maxRecipients || refs.contains(ref) else { mentionInvalid = true; return }
        guard let selected = draft.select(ref: ref, label: member.label, query: active, caret: caret) else { return }
        selectionChanged(selected)
        requestedSelection = selected
        focusRequest += 1
        mentionInvalid = false
    }

    private func loadRoster(_ started: GroupContext?) async {
        guard let started, started.accepts(context, cancelled: Task.isCancelled) else { return }
        do throws(APIError) {
            let result = try await session.api.run(.messagesMembers, ThreadIdInput(threadId: threadId, mentionPicker: true))
            guard started.accepts(context, cancelled: Task.isCancelled), query != nil else { return }
            roster = result.members.filter { $0.mention?.isEmpty == false }
            rosterContext = started
        } catch {
            guard started.accepts(context, cancelled: Task.isCancelled), query != nil else { return }
            if error.isUnauthorized { session.handle(error); return }
            roster = []
            rosterContext = started
        }
    }

    private func send() {
        let outgoing = group ? draft.outgoing() : nil
        let body = outgoing?.body ?? draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
        let refs = outgoing?.refs ?? []
        let spans = outgoing?.spans ?? []
        let snapshot = draft
        let started = context
        guard !body.isEmpty, !sending, !draft.unverified else { return }
        sending = true
        Task {
            defer { sending = false }
            if !group {
                if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesSend, SendMessageInput(threadId: threadId, body: body)) }) != nil {
                    draft = MentionDraft()
                    await sent()
                }
                return
            }
            guard started.accepts(context, cancelled: Task.isCancelled) else { return }
            do throws(APIError) {
                _ = try await session.api.run(.messagesSend, SendMessageInput(threadId: threadId, body: body, mentions: refs.isEmpty ? nil : refs, mentionSpans: spans.isEmpty ? nil : spans))
                guard started.accepts(context, cancelled: Task.isCancelled) else { return }
                if draft == snapshot { draft = MentionDraft() }
                mentionInvalid = false
                session.dataChanged()
                await sent()
            } catch {
                guard started.accepts(context, cancelled: Task.isCancelled) else { return }
                if error.reason == "mention_invalid" || error.code == "mention_invalid" {
                    mentionInvalid = true
                } else {
                    session.handle(error)
                    toasts.error(error)
                }
            }
        }
    }
}

/// Full details page for an event/offering thread (76-13): the chat Details row
/// opens the event/lesson page directly. Nil for other kinds or when the id
/// cannot be resolved — the caller falls back to the legacy details screens.
private func fullDetailsLink(_ thread: Conversation.Thread, session: SessionStore, coachSide: Bool, eventDetails: Bool) async -> AppLink? {
    guard thread.kind == "event" || thread.kind == "offering" else { return nil }
    let listed = (try? await session.api.run(.messagesThreads))?.first(where: { $0.id == thread.id })
    var sid = thread.nextOccurrenceSessionId?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let perDate = listed?.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !perDate.isEmpty { sid = perDate }
    guard let sid, !sid.isEmpty,
          let view = try? await session.api.run(.sessionsGet, SessionIdInput(sessionId: sid)) else { return nil }
    if coachSide {
        if let eventId = view.eventId {
            let dayId = view.id.isEmpty ? sid : view.id
            return eventDetails ? .manageSession(id: dayId) : .eventAttendance(eventId: eventId, dayId: dayId)
        }
        return .manageSession(id: sid)
    }
    if thread.kind == "event" {
        if let reg = thread.viewerRegistrationId?.trimmingCharacters(in: .whitespacesAndNewlines), !reg.isEmpty {
            return .registration(id: reg, token: nil)
        }
        if let eventId = view.eventId { return .event(id: eventId) }
        return nil
    }
    if let booking = thread.viewerBookingId?.trimmingCharacters(in: .whitespacesAndNewlines), !booking.isEmpty {
        return .booking(id: booking, token: nil)
    }
    guard !view.offeringId.isEmpty else { return nil }
    return .offering(id: view.offeringId)
}
