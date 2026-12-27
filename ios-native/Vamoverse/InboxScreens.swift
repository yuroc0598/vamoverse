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
    @State private var archivedDates: [String: [ThreadDate]] = [:]
    @State private var archivedLoading = Set<String>()
    @State private var archivedOffering: (String, String)?
    @State private var seriesInfo: [String: ThreadDatesResult] = [:]
    @State private var seriesLoading = Set<String>()
    @State private var seriesStarting: String?
    @State private var showRequests = false
    @State private var requests: RequestsModel?
    @State private var showInvitations = false
    @State private var invitations: RequestsModel?
    @State private var pendingInvitations = 0
    @State private var handoff = RequestsHandoff()
    @Environment(\.scenePhase) private var phase
    @State private var showNewMessage = false
    @State private var showNewGroup = false
    @State private var showAllStudents = false
    @State private var showConnectors = false
    @State private var plusOpen = false
    @FocusState private var searchFocused: Bool
    @Environment(\.colorScheme) private var scheme

    struct Data: Sendable {
        let threads: [MessageThread]
        let requests: ConnectionRequests?
        let pinned: TodoThread.Pinned?
        let pinnedIds: [String]
        let cast: AllStudentsPin?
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
        .navigationDestination(isPresented: $showAllStudents) { AllStudentsScreen().sagePush() }
        .navigationDestination(isPresented: $showNewGroup) {
            NewGroupScreen(scope: NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration),
                           opened: { threadId in open(threadId, closing: $showNewGroup) },
                           cancelled: { showNewGroup = false })
                .sagePush()
        }
        .navigationDestination(isPresented: Binding(get: { archivedOffering != nil }, set: { if !$0 { archivedOffering = nil } })) {
            if let (offeringId, title) = archivedOffering {
                ArchivedChatsScreen(offeringId: offeringId, title: title, dates: archivedDates[offeringId] ?? []).sagePush()
            }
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
                if let cast = data.cast { AllStudentsPinRow(pin: cast, onOpen: { showAllStudents = true }) }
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
            .overlay {
                if let thread = deleting {
                    deleteCard(thread)
                }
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
                        if group.dates.isEmpty, let series = group.series {
                            seriesApiBranch(group, series: series, pins: pins)
                        } else if expandedSeries.contains(group.offeringId) {
                            seriesRow(group, expanded: true)
                            if let series = group.series {
                                seriesChildLine(generalRow(series))
                            }
                            ForEach(group.dates) { seriesChildLine(threadRow($0, pins: pins, seriesChild: true)) }
                            if let archived = archivedDates[group.offeringId], !archived.isEmpty {
                                seriesChildLine(archivedRow(group: group, count: archived.count))
                            }
                        } else {
                            seriesRow(group, expanded: false)
                        }
                    }
                }
            }
        }
    }

    private func seriesRow(_ group: ChatSeriesGroup, expanded: Bool) -> some View {
        Button {
            if expanded {
                expandedSeries.remove(group.offeringId)
            } else {
                expandedSeries.insert(group.offeringId)
                loadArchived(group)
            }
        } label: {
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
                        Spacer(minLength: 0)
                        VStack(alignment: .trailing, spacing: 2) {
                            if let at = group.latest?.lastMessageAt { ChatRowTime(at: at) }
                            Text(ClassChats.expanderLabel(count: ClassChats.comingDates(group.dates).count, expanded: expanded)).font(.system(size: 13, weight: .bold)).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityLabel(ClassChats.datesPill(ClassChats.comingDates(group.dates).count))
                        }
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

    private func seriesChildLine<Content: View>(_ content: Content) -> some View {
        HStack(spacing: 10) {
            Rectangle().fill(EP.green).frame(width: 2)
            content
        }
        .padding(.leading, 32)
    }

    private func generalRow(_ series: MessageThread) -> some View {
        Button { navigator.open(.conversation(id: series.id), isProvider: session.account?.isProvider ?? false) } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(ClassChats.generalName).chatRowTitleFont().bold().epText(.primary).lineLimit(1)
                    Text(ChatList.preview(series)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            .padding(.vertical, 3)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat.series.general.\(series.id)")
    }

    private func archivedRow(group: ChatSeriesGroup, count: Int) -> some View {
        Button {
            archivedOffering = (group.offeringId, group.title)
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Archived").chatRowTitleFont().epText(.primary).lineLimit(1)
                    Text(count == 1 ? "1 chat" : "\(count) chats").chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(1)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            .padding(.vertical, 3)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat.series.archived.\(group.offeringId)")
    }

    private func loadArchived(_ group: ChatSeriesGroup) {
        guard archivedDates[group.offeringId] == nil, !archivedLoading.contains(group.offeringId) else { return }
        guard let threadId = group.series?.id ?? group.dates.first?.id else { return }
        archivedLoading.insert(group.offeringId)
        Task {
            defer { archivedLoading.remove(group.offeringId) }
            guard let result: ThreadDatesResult = try? await session.api.run(.listThreadDates, ThreadDatesInput(threadId: threadId, archived: true)) else { return }
            archivedDates[group.offeringId] = result.dates
        }
    }

    private func loadSeriesInfo(_ group: ChatSeriesGroup, series: MessageThread) {
        guard seriesInfo[group.offeringId] == nil, !seriesLoading.contains(group.offeringId) else { return }
        seriesLoading.insert(group.offeringId)
        Task {
            defer { seriesLoading.remove(group.offeringId) }
            guard let result: ThreadDatesResult = try? await session.api.run(.listThreadDates, ThreadDatesInput(threadId: series.id)) else { return }
            seriesInfo[group.offeringId] = result
        }
    }

    @ViewBuilder
    private func seriesApiBranch(_ group: ChatSeriesGroup, series: MessageThread, pins: [String]) -> some View {
        if let info = seriesInfo[group.offeringId], ClassChats.modeOf(chat: info.chat, dates: info.dates) == .dates, !ClassChats.visibleDates(info.dates).isEmpty {
            if expandedSeries.contains(group.offeringId) {
                seriesApiRow(group, series: series, info: info, expanded: true)
                seriesChildLine(generalRow(series))
                ForEach(ClassChats.visibleDates(info.dates)) { row in seriesChildLine(seriesApiDateRow(group, series: series, row: row)) }
                if let archived = archivedDates[group.offeringId], !archived.isEmpty {
                    seriesChildLine(archivedRow(group: group, count: archived.count))
                }
            } else {
                seriesApiRow(group, series: series, info: info, expanded: false)
            }
        } else {
            threadRow(series, pins: pins)
                .task { loadSeriesInfo(group, series: series) }
        }
    }

    private func seriesApiRow(_ group: ChatSeriesGroup, series: MessageThread, info: ThreadDatesResult, expanded: Bool) -> some View {
        let coming = ClassChats.comingDateRows(info.dates).count
        return Button {
            if expanded {
                expandedSeries.remove(group.offeringId)
            } else {
                expandedSeries.insert(group.offeringId)
                loadArchived(group)
            }
        } label: {
            HStack(alignment: .center, spacing: scheme == .light ? ChatLook.rowSpacing : 12) {
                ZStack(alignment: .topTrailing) {
                    ChatThreadThumb(thread: series)
                    if series.unread > 0 {
                        Text(series.unread > 99 ? "99+" : String(series.unread)).font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2).chatBadgeLook().offset(x: 6, y: -4)
                            .accessibilityLabel("\(series.unread) unread")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .top) {
                        Text(group.title).font(.headline).lineLimit(2)
                        Spacer(minLength: 0)
                        VStack(alignment: .trailing, spacing: 2) {
                            if let at = series.lastMessageAt { ChatRowTime(at: at) }
                            Text(ClassChats.expanderLabel(count: coming, expanded: expanded)).font(.system(size: 13, weight: .bold)).foregroundStyle(SagePaint.secondaryText)
                                .accessibilityLabel(ClassChats.datesPill(coming))
                        }
                    }
                    Text(ChatList.preview(series)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                }
            }
            .frame(minHeight: 44)
        }
        .accessibilityIdentifier("chat.series.\(group.offeringId)")
    }

    @ViewBuilder
    private func seriesApiDateRow(_ group: ChatSeriesGroup, series: MessageThread, row: ThreadDate) -> some View {
        let title = ArchivedChatsScreen.rowTitle(row)
        let sub = row.preview?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let unread = row.unread ?? 0
        let content = HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(seriesStarting == "\(series.id).\(row.date)" ? "Opening…" : title).chatRowTitleFont().bold().epText(row.past == true ? .secondary : .primary).lineLimit(1)
                Text(sub.isEmpty ? ThreadDateCopy.noMessages : sub).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
            }
            Spacer(minLength: 0)
            if unread > 0 {
                Text("\(unread)").font(.subheadline.weight(.semibold)).epText(.primary)
                    .accessibilityLabel("\(unread) unread")
            }
            Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
        }
        .padding(.vertical, 3)
        .frame(minHeight: 44)
        if let target = row.threadId {
            Button { navigator.open(.conversation(id: target), isProvider: session.account?.isProvider ?? false) } label: {
                content.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("chat.series.date.\(series.id).\(row.date)")
        } else if let sessionId = row.sessionId {
            Button { Task { await startSeriesDate(series: series, sessionId: sessionId, key: "\(series.id).\(row.date)") } } label: {
                content.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(seriesStarting != nil)
            .accessibilityIdentifier("chat.series.date.\(series.id).\(row.date)")
        } else {
            content
                .accessibilityIdentifier("chat.series.date.\(series.id).\(row.date)")
        }
    }

    private func startSeriesDate(series: MessageThread, sessionId: String, key: String) async {
        guard seriesStarting == nil else { return }
        seriesStarting = key
        defer { seriesStarting = nil }
        guard let started: ThreadStarted = try? await session.api.run(.startThread, StartThreadInput(sessionId: sessionId)) else { return }
        navigator.open(.conversation(id: started.threadId), isProvider: session.account?.isProvider ?? false)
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
                    HStack(spacing: 4) {
                        Text(seriesChild ? ChatList.childRowTitle(title: thread.title, startsAt: thread.sessionStartsAt, endsAt: thread.sessionEndsAt, timeZone: thread.sessionTimezone) : thread.title).chatRowTitleFont().chatNameWeight(unread: thread.unread).epText(seriesChild && thread.past ? .secondary : .primary).lineLimit(2)
                        if let handle = FollowGate.rowHandle(username: thread.username, showUsername: thread.showUsername == true) {
                            Text(handle).font(.caption).foregroundStyle(SagePaint.secondaryText).lineLimit(1)
                        }
                    }
                    Text(ChatList.preview(thread)).chatRowPreviewFont().foregroundStyle(ChatMutedStyle()).lineLimit(2)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 4) {
                    if showsEventDates, let dates = thread.eventDateText {
                        if let at = thread.lastMessageAt { ChatRowTime(at: at) }
                        ChatRowEventDates(text: dates, spoken: thread.eventDateSpoken)
                    } else if let at = thread.lastMessageAt { ChatRowTime(at: at) }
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
            try await session.api.run(.moveThreadPin, MoveThreadPinInput(threadId: threadId, beforeThreadId: beforeThreadId))
        }) else { return }
        _ = result.moved
    }

    private func unpinFromList(_ threadId: String) async {
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.unpinThread, PinThreadInput(threadId: threadId))
        }) != nil else { return }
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
        let threads: [MessageThread] = try await session.api.allPages(.listThreads, NoInput())
        let requests = try? await session.api.run(.listConnectionRequests, NoInput())
        let pinned = (try? await session.api.run(.getTodoThread, TodoThreadInput()))?.pinned
        let pinnedIds = threads.filter { $0.pinned }.map(\.id)
        return Data(threads: threads, requests: requests, pinned: pinned, pinnedIds: pinnedIds, cast: await loadCast())
    }

    private func loadCast() async -> AllStudentsPin? {
        guard session.account?.providerId != nil else { return nil }
        guard let audience: BroadcastAudience = try? await session.api.run(.broadcastAudience, NoInput()) else { return nil }
        let list: BroadcastList? = try? await session.api.run(.listBroadcasts, BroadcastListInput(limit: 1))
        var players = false
        if let userId = session.account?.userId, let person: PersonRole = try? await session.api.run(.getPersonRole, PlayerProfileInput(userId: userId)) {
            players = person.role == "hitter"
        }
        return Broadcasts.pin(audience: audience, last: list?.items.first, players: players)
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
        do throws(APIError) {
            var threads: [MessageThread] = []
            var people: [FoundPerson] = []
            var cursor: String? = nil
            repeat {
                let page: ChatSearchResult = try await session.api.run(.searchThreads, SearchThreadsInput(q: q, cursor: cursor))
                threads.append(contentsOf: page.threads)
                people.append(contentsOf: page.people)
                cursor = page.nextCursor
            } while cursor != nil
            result = .success(ChatSearchResult(threads: threads, people: people))
        } catch { result = .failure(error) }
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
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.markThreadUnread, ThreadUnreadInput(threadId: thread.id, unread: swipe == .unread)) }) != nil {
                reconcile(.unread(thread.id, swipe == .unread))
                await session.refreshUnread()
            }
        case .mute, .unmute:
            let muting = swipe == .mute
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.muteThread, ThreadMuteInput(threadId: thread.id, muted: muting)) }) != nil {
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
        if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.hideThread, ThreadHideInput(threadId: thread.id)) }) != nil {
            toasts.success(ChatList.deletedToast(thread))
            reconcile(.hidden(thread.id))
            await session.refreshUnread()
        }
    }

    private func reconcile(_ change: ThreadChange) {
        if case .done(let result) = search { search = .done(ChatSearchGate.apply(result, after: change)) }
    }

    private func deleteCard(_ thread: MessageThread) -> some View {
        EPConfirmCard(
            title: ChatList.deleteTitle(thread),
            message: ChatList.deleteMessage(thread),
            actionLabel: "Delete",
            cardId: "chat.delete.card",
            goId: "chat.delete.go",
            backId: "chat.delete.back",
            onAction: { deleting = nil; Task { await hide(thread) } },
            onBack: { deleting = nil }
        )
    }

    private func start(_ person: FoundPerson) async {
        guard let target = person.start else { return }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, target) }) {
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
        do throws(APIError) { result = .success(try await session.api.run(.listConnectionRequests, NoInput())) } catch { result = .failure(error) }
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
                case .accept: result = .success(try await api.run(.acceptConnection, ConnectionRequestInput(requestId: id)).threadId)
                case .decline:
                    _ = try await api.run(.declineConnection, ConnectionRequestInput(requestId: id))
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
                _ = try await api.run(.hideConnectionRequest, ConnectionRequestInput(requestId: id))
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
                        Button("Try again") { Task { await model.load(session) } }.buttonStyle(EPProminent())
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
    @Environment(CapabilitiesStore.self) private var capabilities
    @Environment(Navigator.self) private var navigator
    @Environment(\.dismiss) private var dismiss
    @State private var reportPush = false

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
                    Button { reportPush = true } label: {
                        HStack(spacing: 14) {
                            Image(systemName: "flag").font(.system(size: 20)).foregroundStyle(EP.red).frame(width: 22)
                            Text(DirectActionCopy.label(.report)).font(.system(size: 15, weight: .semibold)).foregroundStyle(EP.red)
                        }
                        .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
                    }
                    .buttonStyle(.borderless)
                    .disabled(busy)
                    .accessibilityIdentifier("request.report")
                } else {
                    Text(RequestsCopy.gone).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.top, 40).accessibilityIdentifier("request.gone")
                }
            }
            .padding()
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationDestination(isPresented: $reportPush) {
            if let request = model.board.displayRequest(requestId) {
                ReportReasonScreen(messages: [], peerFirst: DirectActionCopy.firstName(request.person.name), peerName: request.person.name) { reason, _ in
                    reportPush = false
                    Task { await runRequestReport(reason) }
                }
            }
        }
        .onDisappear { model.checkPresence(session) }
        .onChange(of: model.answeredDecision[requestId]) { _, decision in if decision == .decline { dismiss() } }
        .onChange(of: model.board.displayRequest(requestId) == nil) { _, gone in if gone { dismiss() } }
    }

    private func runRequestReport(_ reason: DirectReportReason) async {
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.reportConnection, ConnectionReportInput(requestId: requestId, reason: capabilities.enabled(.reportV3) ? reason.wireValue : reason.rawValue))
        }) != nil else { return }
        toasts.success(DirectActionCopy.done(.report))
        navigator.popToRootTab(.chat)
    }
}

struct NewMessageScreen: View {
    var onBack: (() -> Void)? = nil
    let opened: (String) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var query = ""
    @State private var found: [FoundPerson]?
    @State private var searchFailed = false

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "New message", back: { if let onBack { onBack() } else { navigator.pop() } })
        }) {
            Group {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.listChatContacts, NoInput()) }) { contacts, reload in
            let students = Set(contacts.students.map(\.username))
            let studentIds = NewMessage.studentIds(contacts)
            let trimmedQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
            let mine = (session.account?.username ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let rows = FollowGate.newMessageRows(contacts, selfUsername: session.account?.username).sorted { students.contains($0.username) && !students.contains($1.username) }
            let people = (found ?? []).filter { $0.username.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() != mine }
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
                if trimmedQuery.isEmpty {
                    if rows.isEmpty {
                        Text(NewMessage.emptyText).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                            .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.empty")
                    }
                    ForEach(rows) { contact in contactRow(contact, students: students) }
                } else if let _ = found {
                    if people.isEmpty {
                        Text(NewMessage.noMatchText).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                            .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.empty")
                    }
                    ForEach(people) { person in foundRow(person, students: studentIds) }
                } else if searchFailed {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Couldn’t search. Try again.").font(.subheadline.weight(.medium))
                        Button("Try again") { searchFailed = false; found = nil; Task { await runFound(query: trimmedQuery) } }.buttonStyle(.bordered)
                    }
                    .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.failed")
                } else {
                    HStack(spacing: 8) { ProgressView(); Text("Searching…").foregroundStyle(SagePaint.secondaryText) }.frame(maxWidth: .infinity).padding(.vertical, 24)
                        .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.searching")
                }
            }
            .task(id: trimmedQuery) { await runFound(query: trimmedQuery) }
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
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, target) }) {
            opened(started.threadId)
        }
    }

    private func runFound(query: String) async {
        guard !query.isEmpty else { found = nil; searchFailed = false; return }
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        do throws(APIError) {
            let page: ChatSearchResult = try await session.api.run(.searchThreads, SearchThreadsInput(q: String(query.prefix(80))))
            guard !Task.isCancelled else { return }
            found = page.people
            searchFailed = false
        } catch {
            guard !Task.isCancelled else { return }
            searchFailed = true
        }
    }

    private func startFound(_ person: FoundPerson, students: Set<String>) async {
        guard let target = NewMessage.startInput(person, students: students) else { return }
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.startThread, target) }) {
            opened(started.threadId)
        }
    }

    private func contactRow(_ contact: ChatContact, students: Set<String>) -> some View {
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
                    Text(FollowGate.subtitle(label: contact.label, area: contact.area, ntrp: contact.ntrp, utr: contact.utr, roleLabel: contact.roleLabel, username: contact.username, showUsername: contact.showUsername == true)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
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

    private func foundRow(_ person: FoundPerson, students: Set<String>) -> some View {
        Button { Task { await startFound(person, students: students) } } label: {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(EP.tintMint)
                    Text(ChatList.initials(person.name)).font(.system(size: 36 * 0.36, weight: .semibold)).foregroundStyle(EP.ink)
                }
                .frame(width: 36, height: 36)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 0) {
                        Text(person.name).fontWeight(.medium).foregroundStyle(.primary).lineLimit(2)
                        if NewMessage.isStudent(person, students: students) {
                            Text(PlayerPickerModel.studentTag)
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(EP.green)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 1)
                                .background(EP.tintMint, in: Capsule())
                                .padding(.leading, 6)
                        }
                    }
                    Text(FollowGate.subtitle(label: person.name, area: person.area, ntrp: person.ntrp, utr: person.utr, roleLabel: person.roleLabel, username: person.username, showUsername: person.showUsername == true)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 56).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(NewMessage.startInput(person, students: students) == nil)
        .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 16))
        .listRowSeparator(.hidden)
        .overlay(alignment: .bottom) {
            Rectangle().fill(EP.line).frame(height: 1).frame(maxWidth: .infinity)
        }
        .accessibilityIdentifier("newmessage.found.\(person.username)")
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

struct FilledUpInfo: Sendable, Equatable, Identifiable {
    let position: Int?
    let count: Int
    let refunded: Bool
    var id: String { "\(position ?? -1)-\(count)-\(refunded)" }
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
    @State private var addingLevel: Player?
    @State private var paying = false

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
        switch (kind, second) {
        case (ChatRowCopy.paymentSentKind, false):
            if let result: MarkPaidResult = await perform(session, toasts, refresh: true, { () async throws(APIError) in
                try await session.api.run(.markBookingPaid, UpdateAnswerInput(bookingId: bookingId)) }) {
                toasts.success(result.message ?? "Done.")
            }
        case (ChatRowCopy.paymentSentKind, true):
            if await perform(session, toasts, refresh: true, { () async throws(APIError) -> Reminded in
                try await session.api.run(.remindToPay, RemindInput(bookingId: bookingId)) }) != nil {
                toasts.success(BookingChangeCopy.remindedToast)
            }
        case (ChatRowCopy.bookingMovedKind, false):
            if await perform(session, toasts, refresh: true, { () async throws(APIError) -> AcceptChangeResult in
                try await session.api.run(.acceptLessonChange, ChangeAnswerInput(bookingId: bookingId))
            }) != nil { toasts.success(BookingChangeCopy.acceptedToast) }
            return
        case (ChatRowCopy.bookingMovedKind, true):
            await prepareChangeDecline()
            return
        case (ChatRowCopy.inviteKind, true):
            declining = true
            return
        default: return
        }
    }

    private func runAccept(bookingId: String) async {
        answering = true
        defer { answering = false }
        do throws(APIError) {
            let detail: BookingDetail = try await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
            switch InviteCardShown.acceptWay(priceCents: detail.booking.priceCents, dates: detail.confirmAll?.count ?? 1) {
            case .free: break
            case .paySheet:
                paying = true
                return
            case .bookingPage:
                navigator.open(.booking(id: bookingId, token: nil), isProvider: session.account?.isProvider ?? false)
                return
            }
            let accepted = try await session.api.run(.acceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))
            session.dataChanged()
            if let url = accepted.checkoutUrl {
                checkoutPage = HostedPage(url: url)
            } else {
                navigator.recordJustBooked(JustBooked(), bookingId: bookingId)
                toasts.success("Done.")
            }
        } catch {
            if error.reason == "rating_or_tier_missing", let found = await InviteLevelAsk.player(session: session, error: error) {
                addingLevel = found
                return
            }
            if error.reason == "session_full" {
                await showFilled(bookingId: bookingId, position: error.detailNumber("waitlistPosition"))
                return
            }
            session.handle(error)
            if error.reason == "method_required" {
                paying = true
            } else {
                toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
            }
        }
    }

    private func showFilled(bookingId: String, position: Int?) async {
        let detail: BookingDetail? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
        let refunded = detail?.booking.paymentStatus == "refunded"
        session.dataChanged()
        filledInfo = FilledUpInfo(position: position, count: 0, refunded: refunded)
    }

    private func runDecline(bookingId: String) async {
        declining = false
        answering = true
        defer { answering = false }
        let result: Booking? = await perform(session, toasts, refresh: true) { () async throws(APIError) in
            try await session.api.run(.declineInvite, BookingInput(bookingId: bookingId)) }
        if result != nil { toasts.success("You declined.") }
    }

    private func prepareChangeDecline() async {
        guard let bookingId else { return }
        if let detail: BookingDetail = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId)) {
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
            try await session.api.run(.declineLessonChange, ChangeAnswerInput(bookingId: bookingId))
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
        .sheet(item: $filledInfo) { info in
                FilledUpSheet(info: info)
        }
        .acceptPaySheet(bookingId: bookingId, isPresented: $paying, checkoutPage: $checkoutPage, filledInfo: $filledInfo) {}
        .inviteLevelAskSheet(player: $addingLevel) { session.dataChanged() }
        .confirmCardCover(isPresented: Binding { declining || confirmingCancel || confirmingChangeDecline } set: { if !$0 { declining = false; confirmingCancel = false; confirmingChangeDecline = false } }) {
            if declining {
                EPConfirmCard(
                    title: "Decline this invite?",
                    message: nil,
                    actionLabel: "Decline",
                    cardId: "update.decline.card",
                    goId: "update.decline.go",
                    backId: "update.decline.back",
                    onAction: { if let bookingId { Task { await runDecline(bookingId: bookingId) } } },
                    onBack: { declining = false },
                    actionTone: .destructive
                )
            } else if confirmingCancel {
                EPConfirmCard(
                    title: cancelTitle,
                    message: cancelMessage,
                    actionLabel: "Cancel invite",
                    cardId: "update.cancel.card",
                    goId: "update.cancel.go",
                    backId: "update.cancel.back",
                    onAction: { if let bookingId { Task { await runCancel(bookingId: bookingId) } } },
                    onBack: { confirmingCancel = false },
                    backLabel: "Keep invite"
                )
            } else if confirmingChangeDecline {
                EPConfirmCard(
                    title: BookingChangeCopy.declineTitle,
                    message: changeDeclineMessage ?? BookingChangeCopy.declineMessage,
                    actionLabel: BookingChangeCopy.decline,
                    cardId: "update.changeDecline.card",
                    goId: "update.changeDecline.go",
                    backId: "update.changeDecline.back",
                    onAction: { Task { await runDeclineChange() } },
                    onBack: { confirmingChangeDecline = false },
                    backLabel: BookingChangeCopy.back
                )
            }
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
        let detail: BookingDetail? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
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
            try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: bookingId)) }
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
        detail = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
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
    return (answer(m.updateAction) || answer(m.secondAction))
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
private func updateDetailNote(_ message: ChatMessage) -> some View {
    if let detail = message.updateDetail, !detail.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        Text(detail).font(.caption).foregroundStyle(ChatMutedStyle()).multilineTextAlignment(.center)
            .accessibilityIdentifier("conversation.update.detail")
    }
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
    @State private var unblockAsk = false
    @State private var openRuns: Set<String> = []
    @State private var loadedContext: GroupContext?
    @State private var jumpedAnchor = false
    @State private var readSucceeded = true
    @State private var aliasCard: AliasCard?
    @State private var threadEvents: ThreadEvents?
    @State private var returnFocus: String?
    @State private var menuMessage: ChatMessage?
    @State private var quoteDraft: MessageQuote?
    @State private var editingId: String?
    @State private var editText = ""
    @State private var deleteAsk: ChatMessage?
    @State private var left: String?
    @State private var broadcastAsk: BroadcastChatAsk?
    @State private var broadcastEdit: BroadcastChatAsk?
    @State private var editEmptyAsk = false
    @State private var reportPick: ChatMessage?
    @State private var followWorking = false
    @State private var viewerHitter = false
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
                    followTopBanner(conversation.thread)
                    ScrollViewReader { proxy in
                        ScrollView {
                            VStack(spacing: 8) {
                                if conversation.messages.isEmpty { Text("Say hello 👋").foregroundStyle(SagePaint.secondaryText).padding(.top, 40) }
                                if DirectChat.isOneToOne(conversation.thread) {
                                    directRowsView(conversation, threadKind: conversation.thread.kind)
                                } else {
                                    groupRowsView(conversation, threadKind: conversation.thread.kind)
                                }
                                Color.clear.frame(height: 1).id("bottom")
                            }
                            .frame(maxWidth: .infinity)
                            .padding()
                        }
                        .chatThreadBackground()
                        .dismissKeyboardOnTapOutside()
                        .onAppear { settle(proxy) }
                        .onReceive(NotificationCenter.default.publisher(for: .vvRevealLatest)) { note in
                            guard (note.object as? String) == threadId else { return }
                            revealBottom(proxy)
                        }
                        .onReceive(NotificationCenter.default.publisher(for: .vvJumpToMessage)) { note in
                            guard let raw = note.object as? String, raw.hasPrefix("\(threadId)#") else { return }
                            proxy.scrollTo(String(raw.dropFirst(threadId.count + 1)), anchor: .center)
                        }
                        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                        .onChange(of: conversation.messages.count) { _, _ in settle(proxy) }
                        .overlayPreferenceValue(MenuAnchorKey.self) { anchors in menuLayer(anchors) }
                    }
                    if let exhausted = FollowGate.exhaustedNotice(conversation.thread) {
                        FollowExhausted(text: exhausted)
                    } else {
                        if let left = FollowGate.countdown(conversation.thread) {
                            FollowCountdown(text: left)
                        }
                        switch DirectChat.footer(conversation.thread) {
                        case .composer:
                            followComposer(conversation).equatable()
                        case .restricted(let text):
                        if DirectChat.isOneToOne(conversation.thread), conversation.thread.iBlocked == true {
                            VStack(spacing: 6) {
                                Text(text)
                                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                    .multilineTextAlignment(.center)
                                    .frame(maxWidth: .infinity, minHeight: 44)
                                    .padding(.horizontal).padding(.vertical, 8)
                                    .background(.bar)
                                    .accessibilityIdentifier("conversation.restricted")
                                Button { unblockAsk = true } label: {
                                    Text("Unblock")
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundStyle(EP.ink)
                                        .frame(maxWidth: .infinity, minHeight: 48)
                                        .background(Color.white)
                                        .clipShape(RoundedRectangle(cornerRadius: 10))
                                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: 1))
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .padding(.horizontal).padding(.bottom, 8)
                                .accessibilityIdentifier("conversation.unblock")
                            }
                        } else if DirectChat.isOneToOne(conversation.thread) && conversation.thread.iBlocked != true && conversation.thread.pairBlocked != true {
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
                            ReplyPrivatelyFooter(text: text, thread: conversation.thread)
                        }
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
                            if GroupChat.hasMuteRow(conversation.thread, membership: nil, muted: muteState.value), conversation.thread.cantSendReason != "archived" {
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
                            } else {
                                Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
                            }
                        }
                    }
                    if DirectChat.isOneToOne(conversation.thread), !DirectChat.menu(conversation.thread, muted: muteState.value).isEmpty || viewedDate != nil {
                        trailingCluster(thread: conversation.thread)
                    }
                }
            } else if let left {
                ContentUnavailableView(left, systemImage: "bubble.left.and.bubble.right")
                    .toolbar { backOnly }
                    .accessibilityIdentifier("conversation.left")
            } else if let failed {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
                    .toolbar { backOnly }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .toolbar { backOnly }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .overlay {
            if let row = removingDate {
                removeDateCard(row)
            }
        }
        .onChange(of: visible) { _, nowVisible in if !nowVisible { clearConversation() } }
        .task(id: "\(session.account?.userId ?? "")-\(conversation?.messages.contains { $0.mine && $0.broadcast != nil } ?? false)") {
            await loadViewerRole()
        }
        .overlay {
            if unblockAsk, let thread = conversation?.thread {
                EPConfirmCard(
                    title: DirectActionCopy.title(.unblock, name: thread.title) ?? "Unblock?",
                    message: DirectChat.role(thread).flatMap { DirectActionCopy.message(.unblock, name: thread.title, role: $0) },
                    actionLabel: DirectActionCopy.label(.unblock),
                    cardId: "conversation.unblock.card",
                    goId: "conversation.unblock.go",
                    backId: "conversation.unblock.back",
                    onAction: { Task { await runUnblock() }; unblockAsk = false },
                    onBack: { unblockAsk = false },
                    actionTone: .confirm
                )
            }
        }
        .sheet(item: $aliasCard, onDismiss: restoreFocus) { card in
            if card.context.accepts(currentContext()) {
                AliasCardSheet(name: card.name)
            } else {
                Color.clear.onAppear { aliasCard = nil }
            }
        }
        .sheet(item: $reportPick) { message in
            if let conversation, GroupChat.isGroup(conversation.thread) {
                GroupReportScreen(threadId: threadId, opened: currentContext(), context: { currentContext() }, lost: { await refresh() })
            } else if let conversation {
                NavigationStack {
                    ReportReasonScreen(messages: conversation.messages, peerFirst: peerFirstName ?? "", peerName: conversation.thread.title, initial: [message.id]) { reason, ids in
                        runReport(reason, ids.isEmpty ? [message.id] : ids)
                    }
                }
            }
        }
        .overlay {
            if let message = deleteAsk {
                EPConfirmCard(
                    title: MessageActions.deleteTitle(group: conversation.map { GroupChat.isGroup($0.thread) } ?? false, peerFirstName: peerFirstName).title,
                    message: MessageActions.deleteTitle(group: conversation.map { GroupChat.isGroup($0.thread) } ?? false, peerFirstName: peerFirstName).message,
                    actionLabel: "Delete",
                    cardId: "conversation.delete.card",
                    goId: "conversation.delete.go",
                    backId: "conversation.delete.back",
                    onAction: { runDelete(message) },
                    onBack: { deleteAsk = nil }
                )
            } else if let ask = broadcastAsk {
                broadcastCard(ask)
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
        if message.can == nil, canPin, let pins, pinsFor?.accepts(currentContext()) == true, GroupRecords.pinnable(kind: message.kind, body: message.body) {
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
        do throws(APIError) {
            let details = try await session.api.run(.getThreadDetails, ThreadIdInput(threadId: threadId))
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
        guard let change = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.pinMessage, PinInput(threadId: threadId, messageId: messageId)) }) else { return }
        guard started.accepts(currentContext()) else { return }
        pins = change.pins
        pinsFor = started
        pinIndex = 0
        toasts.success(GroupDetailsCopy.pinned)
    }

    private func unpin(_ pinId: String) async {
        let started = currentContext()
        guard let change = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.unpinMessage, UnpinInput(threadId: threadId, pinId: pinId)) }) else { return }
        guard started.accepts(currentContext()) else { return }
        pins = change.pins
        pinsFor = started
        pinIndex = 0
        toasts.success(GroupDetailsCopy.unpinned)
    }

    private func openMenu(_ message: ChatMessage) {
        guard !message.deleted, message.can != nil else { return }
        menuMessage = message
    }

    @ViewBuilder
    private func menuLayer(_ anchors: [Anchor<CGRect>]) -> some View {
        if let message = menuMessage {
            GeometryReader { geo in
                Color.black.opacity(0.15)
                    .onTapGesture { menuMessage = nil }
                if let anchor = anchors.first {
                    let rect = geo[anchor]
                    let boxWidth: CGFloat = 300
                    let boxHeight = MessageActionMenu.boxHeight(message: message)
                    let below = rect.maxY + 12 + boxHeight <= geo.size.height
                    let centerX = min(max(rect.midX, boxWidth / 2 + 8), geo.size.width - boxWidth / 2 - 8)
                    let tipX = min(max(rect.midX, centerX - boxWidth / 2 + 24), centerX + boxWidth / 2 - 24)
                    MessageActionMenu(message: message, pinned: menuPinned(message), onReact: { runReact(message, emoji: $0) }, onCard: { runCard($0, message) })
                        .background(alignment: below ? .top : .bottom) {
                            Rectangle().fill(EP.white).frame(width: 14, height: 14).rotationEffect(.degrees(45))
                                .offset(x: tipX - centerX, y: below ? -8 : 8)
                        }
                        .position(x: centerX, y: below ? rect.maxY + 12 + boxHeight / 2 : rect.minY - 12 - boxHeight / 2)
                }
            }
        }
    }

    private func menuPinned(_ message: ChatMessage) -> Bool {
        guard let pins, pinsFor?.accepts(currentContext()) == true else { return false }
        return GroupRecords.pinId(for: message.id, in: pins) != nil
    }

    private func runReact(_ message: ChatMessage, emoji: String) {
        menuMessage = nil
        let started = currentContext()
        Task {
            if MessageActions.toggle(message, emoji: emoji) {
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.deleteReaction, DeleteReactionInput(threadId: threadId, messageId: message.id)) }) != nil, started.accepts(currentContext()) else { return }
            } else {
                guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.putReaction, PutReactionInput(threadId: threadId, messageId: message.id, emoji: emoji)) }) != nil, started.accepts(currentContext()) else { return }
            }
            await refresh()
        }
    }

    private func runCard(_ card: MessageActions.Card, _ message: ChatMessage) {
        switch card {
        case .quote:
            quoteDraft = MessageQuote(id: message.id, name: message.senderName, oneLine: MessageActions.firstLine(message.displayString))
            menuMessage = nil
            NotificationCenter.default.post(name: .vvFocusComposer, object: threadId)
        case .copy:
            UIPasteboard.general.string = message.displayString
            menuMessage = nil
        case .edit:
            menuMessage = nil
            if isBroadcastCopy(message) {
                Task { await askBroadcast(message, .edit) }
            } else {
                broadcastEdit = nil
                editingId = message.id
                editText = message.body
            }
        case .delete:
            menuMessage = nil
            if isBroadcastCopy(message) {
                Task { await askBroadcast(message, .delete) }
            } else {
                deleteAsk = message
            }
        case .pin:
            menuMessage = nil
            Task { await pin(message.id) }
        case .unpin:
            menuMessage = nil
            if let pins, let pinId = GroupRecords.pinId(for: message.id, in: pins) {
                Task { await unpin(pinId) }
            }
        case .report:
            reportPick = message
            menuMessage = nil
        }
    }

    private func isBroadcastCopy(_ message: ChatMessage) -> Bool {
        conversation.map { BroadcastChat.isCopy(message, in: $0.thread) } ?? false
    }

    private func broadcastCard(_ ask: BroadcastChatAsk) -> some View {
        let editing = ask.action == .edit
        return EPConfirmCard(
            title: editing ? BroadcastChat.editTitle(ask.detail) : BroadcastsCopy.deleteTitle,
            message: editing ? BroadcastChat.editMessage(ask.detail, word: BroadcastLine.word(hitter: viewerHitter)) : BroadcastChat.deleteMessage(ask.detail),
            actionLabel: editing ? BroadcastsCopy.edit : BroadcastsCopy.delete,
            cardId: "conversation.broadcast.card",
            goId: "conversation.broadcast.go",
            backId: "conversation.broadcast.back",
            onAction: { if editing { startBroadcastEdit(ask) } else { deleteBroadcast(ask) } },
            onBack: { broadcastAsk = nil },
            actionTone: editing ? .confirm : .destructive
        )
    }

    private func askBroadcast(_ message: ChatMessage, _ action: BroadcastChatAsk.Action) async {
        guard let broadcastId = message.broadcast?.id else { return }
        let started = currentContext()
        let detail: BroadcastDetail? = await perform(session, toasts, refresh: false, { () async throws(APIError) in try await session.api.run(.getBroadcast, BroadcastIdInput(broadcastId: broadcastId)) })
        guard let detail, started.accepts(currentContext()) else { return }
        let ask = BroadcastChatAsk(action: action, messageId: message.id, detail: detail)
        if action == .edit, !BroadcastChat.asksBeforeEdit(detail) { startBroadcastEdit(ask) } else { broadcastAsk = ask }
    }

    private func startBroadcastEdit(_ ask: BroadcastChatAsk) {
        broadcastAsk = nil
        broadcastEdit = ask
        editText = ask.detail.body
        editingId = ask.messageId
    }

    private func endEdit() {
        editingId = nil
        broadcastEdit = nil
    }

    private func saveBroadcast(_ ask: BroadcastChatAsk, _ next: String) {
        guard BroadcastChat.changes(next, ask.detail) else { endEdit(); return }
        let started = currentContext()
        Task {
            let result: BroadcastChanged? = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.editBroadcast, EditBroadcastInput(broadcastId: ask.detail.id, body: next)) })
            guard let result, started.accepts(currentContext()) else { return }
            endEdit()
            if let line = BroadcastChat.savedLine(result, ask.detail) { toasts.success(line) }
            await refresh()
        }
    }

    private func deleteBroadcast(_ ask: BroadcastChatAsk) {
        let started = currentContext()
        Task {
            let result: BroadcastChanged? = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.deleteBroadcast, BroadcastIdInput(broadcastId: ask.detail.id)) })
            guard result != nil, started.accepts(currentContext()) else { return }
            broadcastAsk = nil
            toasts.success(BroadcastsCopy.deletedToast)
            await refresh()
        }
    }

    private func saveEdit(_ message: ChatMessage) {
        let next = editText.trimmingCharacters(in: .whitespacesAndNewlines)
        if let ask = broadcastEdit, ask.messageId == message.id { saveBroadcast(ask, next); return }
        guard next != message.body.trimmingCharacters(in: .whitespacesAndNewlines) else { editingId = nil; return }
        let started = currentContext()
        Task {
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.editMessage, EditMessageInput(threadId: threadId, messageId: message.id, body: next)) }) != nil, started.accepts(currentContext()) else { return }
            editingId = nil
            await refresh()
        }
    }

    private func runDelete(_ message: ChatMessage) {
        let started = currentContext()
        Task {
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.deleteMessage, DeleteMessageInput(threadId: threadId, messageId: message.id)) }) != nil, started.accepts(currentContext()) else { return }
            deleteAsk = nil
            await refresh()
        }
    }

    private func runReport(_ reason: DirectReportReason, _ ids: [String]) {
        let started = currentContext()
        Task {
            guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.reportThread, ThreadActionInput(threadId: threadId, reason: reason.wireValue, evidenceMessageIds: ids.isEmpty ? nil : Array(ids.prefix(20)))) }) != nil, started.accepts(currentContext()) else { return }
            reportPick = nil
            await refresh()
        }
    }

    private func jumpToMessage(_ id: String) {
        NotificationCenter.default.post(name: .vvJumpToMessage, object: "\(threadId)#\(id)")
    }

    // Build 83 slice F: series date rows + per-viewer date removal.
    private var viewedDate: ThreadDate? {
        guard let conversation else { return nil }
        return ThreadDates.viewed(in: conversation.thread.dates, threadId: conversation.thread.id)
    }

    @ViewBuilder
    private func threadDatesSection() -> some View {
        if let viewed = viewedDate {
            dateBanner(viewed)
        } else if threadHasDates {
            generalBanner()
        }
    }

    private var threadHasDates: Bool {
        guard let conversation else { return false }
        return !ThreadDates.rows(conversation.thread.dates, threadId: conversation.thread.id).isEmpty
    }

    private func dateBanner(_ row: ThreadDate) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(ArchivedChatsScreen.rowTitle(row)).font(.headline).epText(.primary)
            Text(ClassChats.dateBoxNote).font(.caption).epText(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.horizontal).padding(.vertical, 8)
        .accessibilityIdentifier("thread.datebanner")
    }

    private func generalBanner() -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(ClassChats.generalName).font(.headline).epText(.primary)
            Text(ClassChats.generalBoxNote).font(.caption).epText(.secondary).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.horizontal).padding(.vertical, 8)
        .accessibilityIdentifier("thread.generalbanner")
    }

    private func composerPlaceholder(_ conversation: Conversation) -> String {
        if let viewed = ThreadDates.viewed(in: conversation.thread.dates, threadId: conversation.thread.id) {
            if let start = viewed.startsAt {
                return ClassChats.datePlaceholder(VamoFormat.date(start, timeZone: viewed.timezone ?? TimeZone.current.identifier))
            }
            return ClassChats.datePlaceholder(ThreadDates.shortLabel(viewed.date) ?? viewed.date)
        }
        if conversation.thread.kind == "offering", !conversation.thread.dates.isEmpty {
            return ClassChats.generalPlaceholder
        }
        return "Message"
    }

    private func hideDate(_ row: ThreadDate) async {
        let started = currentContext()
        let done: Bool
        if let sessionId = row.sessionId, !sessionId.isEmpty {
            done = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.hideThreadSession, ThreadSessionInput(threadId: threadId, sessionId: sessionId)) }) != nil
        } else {
            done = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.hideThreadDate, ThreadDateInput(threadId: threadId, date: row.date)) }) != nil
        }
        guard done, started.accepts(currentContext()) else { return }
        toasts.success(ThreadDateCopy.removedToast(date: ThreadDates.shortLabel(row.date) ?? row.date))
        navigator.popToRootTab(.chat)
    }

    private func removeDateCard(_ row: ThreadDate) -> some View {
        EPConfirmCard(
            title: ThreadDateCopy.removeTitle(date: ThreadDates.shortLabel(row.date) ?? row.date),
            message: ThreadDateCopy.removeMessage,
            actionLabel: ThreadDateCopy.removeConfirm,
            cardId: "conversation.removeDate.card",
            goId: "conversation.removeDate.go",
            backId: "conversation.removeDate.back",
            onAction: { removingDate = nil; Task { await hideDate(row) } },
            onBack: { removingDate = nil },
            backLabel: ThreadDateCopy.cancel
        )
    }

    private func bubble(_ message: ChatMessage, threadKind: String) -> some View {
        HStack(alignment: .top, spacing: 4) {
            if ChatProfileTap.showsAvatar(message, threadKind: threadKind) { avatar(message, threadKind: threadKind) }
            VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
                VStack(alignment: .leading, spacing: 2) {
                    if !message.mine { Text(ClassChats.authorWithParents(name: message.senderName, parents: message.parentOf)).font(.caption).foregroundStyle(EP.ink) }
                    groupBubbleBody(message)
                }
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .modifier(ChatBubbleOrEditingLook(mine: message.mine, announcement: message.isAnnouncement, editing: editingId == message.id))
                    .overlay {
                        if menuMessage?.id == message.id {
                            RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(EP.sage, lineWidth: 2)
                        }
                    }
                    .overlay(alignment: message.mine ? .bottomTrailing : .bottomLeading) {
                        MessageReactionBadge(reactions: message.reactions).offset(y: 14)
                    }
                    .padding(.bottom, message.reactions.isEmpty ? 0 : 12)
                    .anchorPreference(key: MenuAnchorKey.self, value: .bounds) { menuMessage?.id == message.id ? [$0] : [] }
                    .contextMenu { pinMenu(message) }
                    .onLongPressGesture { openMenu(message) }
                Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar()) + (BroadcastLine.suffix(message: message, hitter: viewerHitter) ?? "")).font(.caption2).foregroundStyle(EP.ink)
                sentViaLabel(message)
            }
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
    }

    @ViewBuilder
    private func groupRow(_ message: ChatMessage, threadKind: String, firstMoves: Set<String>) -> some View {
        if message.moveCard != nil, firstMoves.contains(message.id) {
            moveBubble(message, threadKind: threadKind)
        } else if message.inviteCard != nil {
            inviteCardBubble(message, threadKind: threadKind)
        } else if message.joinCard != nil {
            joinBubble(message, threadKind: threadKind)
        } else if message.lessonRequestCard != nil {
            lessonBubble(message, threadKind: threadKind)
        } else if message.cohostInvite != nil {
            cohostBubble(message, threadKind: threadKind)
        } else {
            switch GroupRowStyle.of(kind: message.kind) {
            case .neutralLine: groupNeutralLine(message)
            case .bubble: bubble(message, threadKind: threadKind)
            }
        }
    }

    private func groupRows(_ conversation: Conversation) -> [ChatRow] {
        let messages = conversation.messages.filter { $0.updateKind != ChatRowCopy.changeAnswerKind }
        return UpdateRuns.group(messages, calendar: ChatMessageTime.calendar(),
                                cut: UpdateRuns.Cut(older: messages.count >= UpdateRuns.windowRows, newer: false))
    }

    @ViewBuilder
    private func groupRowsView(_ conversation: Conversation, threadKind: String) -> some View {
        let rows = groupRows(conversation)
        let firsts = UpdateRuns.firstOfDay(rows)
        let firstMoves = ChatRowCopy.firstMoveIds(messages: conversation.messages)
        ForEach(rows) { row in groupChatRow(row, threadKind: threadKind, firstOfDay: firsts, firstMoves: firstMoves).id(row.id) }
    }

    @ViewBuilder
    private func directRowsView(_ conversation: Conversation, threadKind: String) -> some View {
        let rows = directRows(conversation)
        let firsts = UpdateRuns.firstOfDay(rows)
        let firstInvites = ChatRowCopy.firstInviteIds(messages: conversation.messages)
        let firstMoves = ChatRowCopy.firstMoveIds(messages: conversation.messages)
        ForEach(rows) { row in directRow(row, threadKind: threadKind, firstOfDay: firsts, firstInvites: firstInvites, firstMoves: firstMoves).id(row.id) }
    }

    @ViewBuilder
    private func groupChatRow(_ row: ChatRow, threadKind: String, firstOfDay: Set<String>, firstMoves: Set<String>) -> some View {
        switch row {
        case .message(let message):
            if firstOfDay.contains(message.id) {
                VStack(spacing: 0) {
                    dateChip(ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar()))
                    groupRow(message, threadKind: threadKind, firstMoves: firstMoves).padding(.top, 16)
                }
            } else if UpdateRuns.isTypedUpdate(message) {
                groupRow(message, threadKind: threadKind, firstMoves: firstMoves).padding(.top, 16)
            } else { groupRow(message, threadKind: threadKind, firstMoves: firstMoves) }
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
                if open { ForEach(run.messages) { groupRow($0, threadKind: threadKind, firstMoves: firstMoves) } }
            }
        }
    }

    @ViewBuilder
    private func groupNeutralLine(_ message: ChatMessage) -> some View {
        let rendered = loadedContext
        let link = ChatRowCopy.actionLink(message, coachSide: coachSide)
        let secondLink = message.secondAction.flatMap({ ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)) })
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
                        updateDetailNote(message)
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
                        updateDetailNote(message)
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
                    updateDetailNote(message)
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
    private func directRow(_ row: ChatRow, threadKind: String, firstOfDay: Set<String>, firstInvites: Set<String>, firstMoves: Set<String>) -> some View {
        switch row {
        case .message(let message):
            if firstOfDay.contains(message.id) {
                VStack(spacing: 0) {
                    dateChip(ChatMessageTime.civilDay(message.createdAt, calendar: ChatMessageTime.calendar()))
                    Group {
                        if message.location != nil || message.contact != nil { directBubble(message, threadKind: threadKind) }
                        else if message.kind == "text" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) }
                        else if message.moveCard != nil, message.updateKind != ChatRowCopy.changeAnswerKind, firstMoves.contains(message.id) { moveBubble(message, threadKind: threadKind) }
                        else if message.inviteCard != nil { inviteCardBubble(message, threadKind: threadKind) }
                        else if message.joinCard != nil { joinBubble(message, threadKind: threadKind) }
                        else if message.lessonRequestCard != nil { lessonBubble(message, threadKind: threadKind) }
                        else if message.cohostInvite != nil { cohostBubble(message, threadKind: threadKind) }
                        else if message.updateKind == ChatRowCopy.inviteKind, inviteBubbleDetail(message) != nil, firstInvites.contains(message.id) { inviteBubble(message, threadKind: threadKind) }
                        else { directSystemLine(message) }
                    }.padding(.top, 16)
                }
            } else if message.location != nil || message.contact != nil { directBubble(message, threadKind: threadKind) }
            else if message.kind == "text" && !UpdateRuns.isTypedUpdate(message) { directBubble(message, threadKind: threadKind) }
            else if message.moveCard != nil, message.updateKind != ChatRowCopy.changeAnswerKind, firstMoves.contains(message.id) { moveBubble(message, threadKind: threadKind) }
            else if message.inviteCard != nil { inviteCardBubble(message, threadKind: threadKind) }
            else if message.joinCard != nil { joinBubble(message, threadKind: threadKind) }
            else if message.lessonRequestCard != nil { lessonBubble(message, threadKind: threadKind) }
            else if message.cohostInvite != nil { cohostBubble(message, threadKind: threadKind) }
            else if message.updateKind == ChatRowCopy.inviteKind, inviteBubbleDetail(message) != nil, firstInvites.contains(message.id) {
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
        let link = !message.mine ? ChatRowCopy.actionLink(message, coachSide: coachSide) : nil
        let secondLink = !message.mine ? message.secondAction.flatMap({ ChatRowCopy.recapLink($0, coachSide: coachSide, focus: ChatRowCopy.focusRef(message)) }) : nil
        let answers = UpdateAnswerButtons.answersShown(kind: message.updateKind, bookingId: message.updateBookingId, first: message.updateAction, second: message.secondAction, canAct: !message.mine)
        let directional = message.updateKind == ChatRowCopy.inviteKind || message.updateKind == ChatRowCopy.bookingMovedKind
        let inset: Edge.Set = directional ? (coachSide ? .leading : .trailing) : .horizontal
        VStack(spacing: 2) {
            if answers {
                VStack(spacing: 6) {
                    Text(viewerLine(message, viewerId: viewerId)).font(.footnote).multilineTextAlignment(.center).foregroundStyle(EP.ink)
                    updateTimeNote(message)
                    updateDetailNote(message)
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
                        updateDetailNote(message)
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
                        updateDetailNote(message)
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
                    updateDetailNote(message)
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
                    .modifier(ChatBubbleOrEditingLook(mine: message.mine, announcement: false, editing: editingId == message.id))
                    .overlay {
                        if menuMessage?.id == message.id {
                            RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(EP.sage, lineWidth: 2)
                        }
                    }
                    .overlay(alignment: message.mine ? .bottomTrailing : .bottomLeading) {
                        MessageReactionBadge(reactions: message.reactions).offset(y: 14)
                    }
                    .padding(.bottom, message.reactions.isEmpty ? 0 : 12)
                    .anchorPreference(key: MenuAnchorKey.self, value: .bounds) { menuMessage?.id == message.id ? [$0] : [] }
                    .onLongPressGesture { openMenu(message) }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar()) + (BroadcastLine.suffix(message: message, hitter: viewerHitter) ?? "")).font(.caption2).foregroundStyle(EP.ink)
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
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar()) + (BroadcastLine.suffix(message: message, hitter: viewerHitter) ?? "")).font(.caption2).foregroundStyle(EP.ink)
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

    private func moveBubble(_ message: ChatMessage, threadKind: String) -> some View {
        let peer = conversation?.thread.peer?.label
        let grouped = conversation.map { GroupChat.isGroup($0.thread) } ?? false
        return ChatRowWidth(kind: .message(mine: message.mine)) {
            HStack(alignment: .top, spacing: 4) {
                if !message.mine { avatar(message, threadKind: threadKind) }
                VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
                    if let card = message.moveCard {
                        MoveCardView(card: card, otherName: peer, inClassChat: grouped, viewerIsCoach: CardSide.moveViewerIsCoach(card: card, readerUserId: session.account?.userId, fallbackIsProvider: coachSide), openMine: message.mine, idPrefix: "conversation.move") { await refresh() }
                    }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar()) + (BroadcastLine.suffix(message: message, hitter: viewerHitter) ?? "")).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
    }

    private func inviteCardBubble(_ message: ChatMessage, threadKind: String) -> some View {
        let peer = conversation?.thread.peer?.label
        let provider = session.account?.isProvider ?? false
        let own = message.inviteCard.map { CardSide.inviteViewerIsCoach(card: $0, readerPlayerId: session.account?.playerId, readerName: session.account?.displayName, fallbackIsProvider: provider) } ?? provider
        return ChatRowWidth(kind: .message(mine: own)) {
            HStack(alignment: .top, spacing: 4) {
                if !own { avatar(message, threadKind: threadKind) }
                VStack(alignment: own ? .trailing : .leading, spacing: 2) {
                    if let card = message.inviteCard {
                        InviteCardView(card: card, viewerIsCoach: own, otherName: peer, viewPath: message.secondAction?.path ?? message.updateAction?.path, idPrefix: "conversation.invite") { await refresh() }
                    }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
    }

    private func cohostBubble(_ message: ChatMessage, threadKind: String) -> some View {
        let reader = session.account?.userId
        let own = message.cohostInvite.map { CohostCardShown.side(card: $0, readerUserId: reader) == .inviter } ?? false
        return ChatRowWidth(kind: .message(mine: own)) {
            HStack(alignment: .top, spacing: 4) {
                if !own { cardAskerFace() }
                VStack(alignment: own ? .trailing : .leading, spacing: 2) {
                    if let card = message.cohostInvite {
                        CohostCardView(card: card, readerUserId: reader, idPrefix: "conversation.cohost") { await refresh() }
                    }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
    }

    private func joinBubble(_ message: ChatMessage, threadKind: String) -> some View {
        let provider = session.account?.isProvider ?? false
        let reader = session.account?.displayName
        let peer = conversation?.thread.peer?.label
        let coach = message.joinCard.map { CardSide.joinViewerIsCoach(card: $0, readerName: reader, askerName: CardSide.chatAskerName(coachName: $0.coachName, readerName: reader, peerLabel: peer, peerFirstName: peerFirstName), fallbackIsProvider: provider) } ?? provider
        let own = !coach
        return ChatRowWidth(kind: .message(mine: own)) {
            HStack(alignment: .top, spacing: 4) {
                if !own { cardAskerFace() }
                VStack(alignment: own ? .trailing : .leading, spacing: 2) {
                    if let card = message.joinCard {
                        JoinCardView(card: card, viewerIsCoach: !own, idPrefix: "conversation.join", otherName: peerFirstName) { await refresh() }
                    }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
    }

    private func lessonBubble(_ message: ChatMessage, threadKind: String) -> some View {
        let provider = session.account?.isProvider ?? false
        let coach = message.lessonRequestCard.map { CardSide.lessonViewerIsCoach(card: $0, readerProviderId: session.account?.providerId, fallbackIsProvider: provider) } ?? provider
        let own = !coach
        return ChatRowWidth(kind: .message(mine: own)) {
            HStack(alignment: .top, spacing: 4) {
                if !own { cardAskerFace() }
                VStack(alignment: own ? .trailing : .leading, spacing: 2) {
                    if let card = message.lessonRequestCard {
                        LessonCardView(card: card, viewerIsCoach: !own, idPrefix: "conversation.lesson") { await refresh() }
                    }
                    Text(ChatMessageTime.text(message.createdAt, now: Date(), calendar: ChatMessageTime.calendar())).font(.caption2).foregroundStyle(EP.ink)
                    sentViaLabel(message)
                }
            }
        }
    }

    @ViewBuilder
    private func inviteBubbleContent(_ message: ChatMessage, author: String?) -> some View {        switch inviteBubbleDetail(message) {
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
            detail = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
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
            event = try? await session.api.run(.getEvent, EventIdInput(eventId: eventId))
        }
    }

    @ViewBuilder
    private func bubbleContent(_ message: ChatMessage) -> some View {
        if editingId == message.id {
            MessageEditField(text: $editText, onCancel: { endEdit() }, onSave: { saveEdit(message) })
        } else {
            if let quote = message.quote {
                MessageQuotedLine(quote: quote, mine: message.mine) { jumpToMessage(quote.id) }
            }
            if let location = message.location {
                LocationCardView(location: location, address: nil)
            } else if let contact = message.contact {
                ContactCardView(contact: contact, roleLine: nil, onViewPage: contactPageLink(contact, isProvider: session.account?.isProvider ?? false).map { link in { navigator.open(link, isProvider: false) } })
            } else if message.isAnnouncement {
                VStack(alignment: .leading, spacing: GroupLookSpec.announcementLabelGap) {
                    AnnouncementLabel()
                    Text(message.displayText)
                }
            } else if message.deleted {
                Text(message.displayText).italic().foregroundStyle(message.mine ? EP.white.opacity(0.8) : SagePaint.secondaryText)
            } else {
                Text(message.displayText)
            }
            if message.editedAt != nil, !message.deleted {
                Text("Edited").font(.caption2).foregroundStyle(message.mine ? EP.white.opacity(0.85) : SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .accessibilityIdentifier("conversation.edited")
            }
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
        case .account(let userId):
            guard tapContext.accepts(currentContext()) else { return }
            navigator.open(.player(userId: userId), isProvider: session.account?.isProvider ?? false)
        case .aliasCard(let name):
            guard tapContext.accepts(currentContext()) else { return }
            returnFocus = id
            aliasCard = AliasCard(messageId: id, name: name, context: tapContext)
        case .inert:
            break
        }
    }

    @ViewBuilder
    private func cardAskerFace() -> some View {
        if let thread = conversation?.thread {
            switch ChatPeerHeader.face(thread, loaded: loadedContext, current: currentContext()) {
            case .none:
                Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
            case .generated(let name):
                peerFace(Avatar(name: name, photoUrl: nil, size: avatarSize), thread: thread, current: currentContext())
            case .photo(let name, let url):
                peerFace(Avatar(name: name, photoUrl: url, size: avatarSize), thread: thread, current: currentContext())
            }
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

    private var backButton: some View {
        Button { navigator.pop() } label: {
            Image(systemName: "chevron.left")
                .font(.body.weight(.semibold))
                .foregroundStyle(EP.green)
                .frame(width: 42, height: 42)
                .background(EP.white, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
    }

    @ToolbarContentBuilder private var backOnly: some ToolbarContent {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), scheme == .light {
            ToolbarItem(placement: .topBarLeading) { backButton }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: .topBarLeading) { backButton }
        }
        #else
        ToolbarItem(placement: .topBarLeading) { backButton }
        #endif
    }

    private func leadingCluster(thread: Conversation.Thread) -> some View {
                    HStack(spacing: 4) {
                        backButton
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
                        VStack(spacing: 8) {
                            if conversation.messages.isEmpty { Text("Say hello 👋").foregroundStyle(SagePaint.secondaryText).padding(.top, 40) }
                            if DirectChat.isOneToOne(conversation.thread) {
                                directRowsView(conversation, threadKind: conversation.thread.kind)
                            } else {
                                groupRowsView(conversation, threadKind: conversation.thread.kind)
                            }
                            Color.clear.frame(height: 1).id("bottom")
                        }
                        .frame(maxWidth: .infinity)
                        .padding()
                    }
                    .chatThreadBackground()
                    .dismissKeyboardOnTapOutside()
                    .onAppear { settle(proxy) }
                    .onReceive(NotificationCenter.default.publisher(for: .vvRevealLatest)) { note in
                        guard (note.object as? String) == threadId else { return }
                        revealBottom(proxy)
                    }
                    .onReceive(NotificationCenter.default.publisher(for: .vvJumpToMessage)) { note in
                        guard let raw = note.object as? String, raw.hasPrefix("\(threadId)#") else { return }
                        proxy.scrollTo(String(raw.dropFirst(threadId.count + 1)), anchor: .center)
                    }
                    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                    .onChange(of: conversation.messages.count) { _, _ in settle(proxy) }
                    .overlayPreferenceValue(MenuAnchorKey.self) { anchors in menuLayer(anchors) }
                }
                switch DirectChat.footer(conversation.thread) {
                case .composer:
                    MessageComposer(threadId: threadId, group: GroupChat.isGroup(conversation.thread), liveContext: { currentContext() }, sent: { await refresh() }, canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(conversation.thread).isEmpty, people: conversation.thread.people, children: Set((conversation.thread.peer?.children ?? []).map(\.id)), onInvitePlayers: { inviteTrayPlayers($0) }, quote: quoteDraft, onClearQuote: { quoteDraft = nil }, quoteSent: { quoteDraft = nil }, placeholder: composerPlaceholder(conversation)).equatable()
                case .restricted(let text):
                    if DirectChat.isOneToOne(conversation.thread), conversation.thread.iBlocked == true {
                        VStack(spacing: 6) {
                            Text(text)
                                .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .padding(.horizontal).padding(.vertical, 8)
                                .background(.bar)
                                .accessibilityIdentifier("conversation.restricted")
                            Button { unblockAsk = true } label: {
                                Text("Unblock")
                                    .font(.system(size: 15, weight: .semibold))
                                    .foregroundStyle(EP.ink)
                                    .frame(maxWidth: .infinity, minHeight: 48)
                                    .background(Color.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: 1))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .padding(.horizontal).padding(.bottom, 8)
                            .accessibilityIdentifier("conversation.unblock")
                        }
                    } else if DirectChat.isOneToOne(conversation.thread) && conversation.thread.iBlocked != true && conversation.thread.pairBlocked != true {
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
                        ReplyPrivatelyFooter(text: text, thread: conversation.thread)
                    }
                }
            }
        }
    }

    private func groupHeader(_ conversation: Conversation) -> some View {
        let thread = conversation.thread
        let top = thread.kind == "offering" ? ClassChats.chatTop(thread: thread, players: thread.players) : nil
        let title = top?.title ?? GroupChat.header(thread)?.title ?? thread.displayTitle
        let subtitle = top?.subtitle ?? GroupChat.header(thread)?.subtitle
        return ZStack(alignment: .trailing) {
            EPPageHeader(title: title, back: { navigator.pop() }, avatar: thread.kind == "offering" ? AnyView(Avatar(name: title, photoUrl: nil, size: 26)) : nil, subtitle: subtitle, bandHeight: 62, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12, titleTap: { openDetails(conversation.thread) })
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
                inviteSettings = try await session.api.run(.getCoachSettings, NoInput())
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
        case .account(let userId):
            guard tapContext.accepts(currentContext()) else { return }
            navigator.open(.player(userId: userId), isProvider: session.account?.isProvider ?? false)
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

    @ViewBuilder
    private func followTopBanner(_ thread: Conversation.Thread) -> some View {
        if let banner = FollowGate.banner(thread) {
            FollowBanner(banner: banner, canFollow: !(thread.peer?.userId ?? "").isEmpty, working: followWorking) {
                runFollow(thread)
            }
        }
    }

    private func followComposer(_ conversation: Conversation) -> MessageComposer {
        let thread = conversation.thread
        return MessageComposer(threadId: threadId, group: GroupChat.isGroup(thread), liveContext: { currentContext() }, sent: { await refresh() }, canInvite: (session.account?.isProvider ?? false) && !inviteCandidates(thread).isEmpty, people: thread.people, children: Set((thread.peer?.children ?? []).map(\.id)), onInvitePlayers: { inviteTrayPlayers($0) }, quote: quoteDraft, onClearQuote: { quoteDraft = nil }, quoteSent: { quoteDraft = nil }, showPlus: FollowGate.showsPlus(thread), resolveSendError: { [thread] in FollowGate.sendFailure($0, thread: thread) }, placeholder: composerPlaceholder(conversation), peerFirst: DirectChat.isOneToOne(thread) ? InviteOptions.firstName(thread.title) : "")
    }

    private func runFollow(_ thread: Conversation.Thread) {        guard let userId = thread.peer?.userId?.trimmingCharacters(in: .whitespacesAndNewlines), !userId.isEmpty, !followWorking else { return }
        followWorking = true
        Task {
            defer { followWorking = false }
            let resolve: (APIError) -> String = { error in
                let reason = error.reason ?? error.code
                if reason == "phone_not_verified" { return "Verify your phone number to follow people." }
                if reason == "blocked" || reason == "blocked_pair" { return "You can\u{2019}t follow \(FollowGate.peerFirstName(thread))." }
                return error.message
            }
            if await perform(session, toasts, resolveError: resolve, { () async throws(APIError) in try await session.api.run(.followPerson, FollowPersonInput(userId: userId)) }) != nil {
                await refresh()
            }
        }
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

    private func loadViewerRole() async {
        guard let userId = session.account?.userId,
              conversation?.messages.contains(where: { $0.mine && $0.broadcast != nil }) == true else { return }
        guard let role: ViewerBroadcastRole = try? await session.api.run(.getViewerRole, PlayerProfileInput(userId: userId)) else { return }
        viewerHitter = role.role == "hitter"
    }

    private func runUnblock() async {
        let started = currentContext()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        guard await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.unblockThread, ThreadIdInput(threadId: threadId)) }) != nil else { return }
        guard started.accepts(currentContext()) else { return }
        toasts.success(DirectActionCopy.done(.unblock))
        session.dataChanged()
        await refresh()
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
        guard let window: AnchoredWindow = try? await session.api.run(.listMessagesAround, ReadAroundInput(threadId: threadId, messageId: anchor)),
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
        do throws(APIError) {
            let fresh = try await session.api.readConversation(threadId: threadId)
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
            if left != nil { left = nil }
            if DirectChat.isOneToOne(fresh.thread) {
                threadEvents = try? await session.api.run(.getThreadEvents, ThreadEventsInput(threadId: threadId))
            } else if threadEvents != nil { threadEvents = nil }
            muteState.read(fresh.thread.muted, token: muteToken)
            notifyState.read(fresh.thread.notify, token: notifyToken)
            if failed != nil { failed = nil }
            return true
        } catch {
            if ChatRead.clearsStale(start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) { clearConversation(); return false }
            if ChatRead.clearsOnDenial(error, start, current: currentContext(), cancelled: Task.isCancelled, gate: readGate) {
                if let thread = conversation?.thread { left = ClassChats.leftLine(thread) }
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
    case classAddPeople
    case classRemovePeople
    case report(GroupContext)
    case chatWeeks
    case archivedChats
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
    @State private var chatInfo: ThreadDatesResult?
    @State private var chatFor: GroupContext?
    @State private var chatArchived: [ThreadDate]?
    @State private var changeAsk: ClassChats.Mode?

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
        GroupSettingsShell(title: GroupChatCopy.settings, groupTitle: ClassChats.settingsTitle(thread: thread, chatMode: chatInfo?.chat)) { listBody }
    }

    private var listBody: some View {
        let setting = notify.value
        return List {
            Section {
            if let pinned {
                // Pin tap records intent synchronously (async dispatch rides .task below):
                // a bare Task{} in this List-row action never fired on device (83w).
                Toggle(isOn: Binding(get: { pinned }, set: { _ in pinWant = !pinned })) {
                    ChatMenuRowLabel(title: ThreadPinTopCopy.pin, systemImage: "pin")
                        .contentShape(Rectangle())
                }
                .toggleStyle(VamoToggleStyle())
                .epRow()
                .disabled(pinWant != nil)
                .accessibilityIdentifier("group.settings.pinTop")
                // Clear the intent only after the send completes: nil-ing first cancels this task mid-flight (83z).
                .task(id: pinWant) { if let want = pinWant { await togglePin(!want); pinWant = nil } }
            }
            if let setting, NotifyOptions.available(oneToOne: false, setting: setting) {
                Button { push = .notifications } label: {
                    LocalPushLabel {
                        HStack(spacing: 10) {
                            Image(systemName: "bell").frame(width: 16)
                            GroupSettingsRowLabel(title: NotifyCopy.title, summary: NotifyOptions.summary(setting))
                        }
                    }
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
                if thread.coach == false { showNameRow }
            } header: { SageHeader("Just for you") }
            Section {
                if thread.coach == true, thread.kind == "offering", thread.offeringId != nil, !denied { classPeopleRows }
                if PostingGate.capable(canSetMode: GroupChat.canSetMode(thread), accepted: accepted), !denied { postingRow }
                if GroupChat.isAdultGroup(thread) { AdultGroupSettingsMount(threadId: threadId, thread: thread, context: context, store: adultStore, openAddPeople: { push = .addPeople }) }
            } header: { SageHeader("For the whole group") }
            if thread.coach == true, denied { recoveryRows }
            if thread.coach == false { memberTail }
            chatSection
            archivedSettingsRow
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
            } else if let ask = changeAsk {
                let question = ClassChats.changeQuestion(to: ask)
                EPConfirmCard(
                    title: question.title,
                    message: question.message,
                    actionLabel: "Change",
                    cardId: "group.chat.change.card",
                    goId: "group.chat.change.go",
                    backId: "group.chat.change.back",
                    onAction: { Task { await applyMode(ask) }; changeAsk = nil },
                    onBack: { changeAsk = nil },
                    actionTone: .confirm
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
        .task(id: context()) { await loadChat() }
    }

    private func loadChat() async {
        let started = context()
        guard started.userId != nil, thread.kind == "offering", thread.offeringId != nil else { return }
        guard let info: ThreadDatesResult = try? await session.api.run(.listThreadDates, ThreadDatesInput(threadId: threadId)) else { return }
        guard started.accepts(context()) else { return }
        chatInfo = info
        chatFor = started
        if let archived: ThreadDatesResult = try? await session.api.run(.listThreadDates, ThreadDatesInput(threadId: threadId, archived: true)), started.accepts(context()) {
            chatArchived = archived.dates
        }
    }

    private func applyMode(_ mode: ClassChats.Mode) async {
        guard let offeringId = thread.offeringId else { return }
        let started = context()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        let saved: OfferingSaved? = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.updateOfferingChat, ChatModeInput(offeringId: offeringId, chat: mode.rawValue))
        })
        guard saved != nil, started.accepts(context()) else { return }
        toasts.success("Saved.")
        await loadChat()
    }

    private func pickWeeks(_ weeks: Int?) async {
        guard let offeringId = thread.offeringId else { return }
        let started = context()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        let saved: OfferingSaved? = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.updateOfferingChat, ChatModeInput(offeringId: offeringId, archiveAfterWeeks: weeks))
        })
        guard saved != nil, started.accepts(context()) else { return }
        toasts.success("Saved.")
        push = nil
        await loadChat()
    }

    // Conversation pin-to-top (server persists per-viewer order).
    private func loadPinned() async {
        pinned = thread.pinned
    }

    private func togglePin(_ now: Bool) async {
        let started = context()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        if now {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.unpinThread, PinThreadInput(threadId: threadId))
            }) != nil else { return }
            guard started.accepts(context()) else { return }
            pinned = !now
            toasts.success(GroupDetailsCopy.unpinned)
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.pinThread, PinThreadInput(threadId: threadId))
            }) != nil else { return }
            guard started.accepts(context()) else { return }
            pinned = !now
            toasts.success(GroupDetailsCopy.pinned)
        }
    }

    @ViewBuilder private var showNameRow: some View {
        if let loaded = loadedMembership, !denied, let shown = loaded.showName {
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
    }

    @ViewBuilder private var memberTail: some View {
        if let loaded = loadedMembership, !denied {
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

    @ViewBuilder private var chatSection: some View {
        if thread.kind == "offering", thread.offeringId != nil, thread.coach == true,
           chatFor?.accepts(context()) == true,
           let mode = chatInfo?.chat.flatMap(ClassChats.Mode.init(rawValue:)) {
            ClassChatModeSection(mode: mode, weeks: chatInfo?.archiveAfterWeeks, onMode: { changeAsk = $0 }, onWeeks: { push = .chatWeeks })
        }
    }

    @ViewBuilder private var archivedSettingsRow: some View {
        if thread.kind == "offering", thread.offeringId != nil,
           chatFor?.accepts(context()) == true,
           let archived = chatArchived, !archived.isEmpty {
            Button { push = .archivedChats } label: {
                HStack(spacing: 10) {
                    Image(systemName: "archivebox").frame(width: 16)
                    GroupSettingsRowLabel(title: ClassChats.archivedName, summary: "\(archived.count)")
                }
            }
            .buttonStyle(.plain)
            .epRow()
            .accessibilityIdentifier("group.settings.archived")
        }
    }

    private var postingRow: some View {
        Button { push = .posting(context()) } label: {
            LocalPushLabel {
                HStack(spacing: 10) {
                    Image(systemName: "text.bubble").frame(width: 16)
                    GroupSettingsRowLabel(title: GroupChatCopy.whoCanPost, summary: shownMode.map { GroupChatCopy.postingValue($0) })
                }
            }
        }
        .buttonStyle(.plain)
        .epRow()
        .accessibilityIdentifier("group.settings.posting")
    }

    private var classPeopleRows: some View {
        Group {
            Button { push = .classAddPeople } label: {
                LocalPushLabel { ChatMenuRowLabel(title: ClassChatPeopleCopy.addPeople, systemImage: "person.badge.plus") }
            }
            .buttonStyle(.plain)
            .epRow()
            .accessibilityIdentifier("group.settings.classAddPeople")
            Button { push = .classRemovePeople } label: {
                LocalPushLabel { ChatMenuRowLabel(title: ClassChatPeopleCopy.removePeople, systemImage: "person.badge.minus") }
            }
            .buttonStyle(.plain)
            .epRow()
            .accessibilityIdentifier("group.settings.classRemovePeople")
        }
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
        case .classAddPeople:
            ClassChatAddPeopleScreen(threadId: threadId)
        case .classRemovePeople:
            ClassChatRemovePeopleScreen(threadId: threadId, classTitle: thread.title)
        case .report(let opened):
            GroupReportScreen(threadId: threadId, opened: opened, context: context, lost: { await loadMembership() })
        case .chatWeeks:
            ClassChatWeeksScreen(weeks: chatInfo?.archiveAfterWeeks) { weeks in Task { await pickWeeks(weeks) } }
        case .archivedChats:
            if let offeringId = thread.offeringId {
                ArchivedChatsScreen(offeringId: offeringId, title: thread.title, dates: chatArchived ?? [])
            }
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
                let result = try await session.api.run(.muteThread, ThreadMuteInput(threadId: threadId, muted: wanted))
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
            let fresh: GroupMembership = try await session.api.run(.listThreadMembers, ThreadIdInput(threadId: threadId))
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
        guard await dispatch(intended, { () async throws(APIError) in try await session.api.run(.setThreadShowName, ShowNameInput(threadId: threadId, show: show)) }) != nil else { return false }
        guard !Task.isCancelled, intended.accepts(context()) else { return false }
        toasts.success(GroupChatCopy.saved)
        await loadMembership()
        return true
    }

    private func leave(intended: GroupContext) async {
        guard intended.userId != nil, intended.accepts(context()), !denied, !writesBusy, GroupChat.canDispatchLeave(thread, membership: loadedMembership) else { return }
        working = true
        defer { working = false }
        guard await dispatch(intended, { () async throws(APIError) in try await session.api.run(.leaveThread, ThreadIdInput(threadId: threadId)) }) != nil else { return }
        guard !Task.isCancelled, intended.accepts(context()) else { return }
        toasts.success(GroupChatCopy.left)
        navigator.open(.messages, isProvider: session.account?.isProvider ?? false)
    }

    private func setMode(_ value: String, intended: GroupContext) async {
        guard intended.userId != nil, intended.accepts(context()), live(), !denied, !writesBusy, GroupChat.canDispatchMode(thread, value: value, shown: shownMode) else { return }
        working = true
        defer { working = false }
        guard let result = await dispatch(intended, { () async throws(APIError) in try await session.api.run(.setThreadMode, ThreadModeInput(threadId: threadId, mode: value)) }) else { return }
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
        GroupSettingsShell(title: GroupChatCopy.whoCanPost, groupTitle: nil) { listBody }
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
                Text(NotifyCopy.bookingsNote)
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .accessibilityIdentifier("group.notify.bookingsNote")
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
            GroupChoiceLightLabel(title: option.label, selected: option.selected, hasChoice: option.choice != nil, detail: option.detail)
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
            let result = try await session.api.run(.updateThreadNotifications, NotifyInput(threadId: threadId, choice: choice))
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

struct ChatMenuRowLabel: View {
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

enum EPConfirmTone {
    case destructive
    case confirm
}

struct EPConfirmAction: Identifiable {
    let id: String
    let title: String
    var tone: EPConfirmTone = .destructive
    let run: () -> Void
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
    var actionTone: EPConfirmTone = .destructive
    var backLabel = "Back"
    var field: AnyView? = nil
    var actionEnabled = true
    var actions: [EPConfirmAction]? = nil

    static func choices(title: String, message: String?, actions: [EPConfirmAction], cardId: String, backId: String, backLabel: String = "Back", onBack: @escaping () -> Void) -> EPConfirmCard {
        EPConfirmCard(title: title, message: message, actionLabel: "", cardId: cardId, goId: "", backId: backId, onAction: {}, onBack: onBack, backLabel: backLabel, actions: actions)
    }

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
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.top, 8)
                    }
                    if let field {
                        field
                            .padding(.top, 12)
                    }
                    if let actions {
                        ForEach(actions) { action in
                            actionButton(title: action.title, tone: action.tone, id: "\(cardId).go.\(action.id)", run: action.run)
                                .padding(.top, 16)
                        }
                    } else {
                        actionButton(title: actionLabel, tone: actionTone, id: goId, run: onAction)
                            .disabled(!actionEnabled)
                            .opacity(actionEnabled ? 1 : 0.5)
                            .padding(.top, 16)
                    }
                    Button { onBack() } label: {
                        Text(backLabel)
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

    private func actionButton(title: String, tone: EPConfirmTone, id: String, run: @escaping () -> Void) -> some View {
        Button { run() } label: {
            Text(title)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tone == .confirm ? EP.white : EP.red)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(tone == .confirm ? EP.green : Color.white)
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(tone == .confirm ? EP.green : EP.red, lineWidth: 1))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
}

extension View {
    func confirmCardCover<Card: View>(isPresented: Binding<Bool>, @ViewBuilder card: @escaping () -> Card) -> some View {
        fullScreenCover(isPresented: isPresented) {
            card()
                .presentationBackground(.clear)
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
                HStack(spacing: 14) {
                    Image(systemName: "pin").font(.system(size: 20)).foregroundStyle(EP.ink).frame(width: 22)
                    Text(ThreadPinTopCopy.chatTop).font(.system(size: 15, weight: .semibold))
                    Spacer(minLength: 0)
                    SwitchButton(on: pinWant ?? pinned, action: { pinWant = !pinned }, label: ThreadPinTopCopy.chatTop)
                        .accessibilityLabel(ThreadPinTopCopy.chatTop)
                }
                .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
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
                    onBack: { reportReason = nil; answer(false) },
                    actionTone: asking == .unblock ? .confirm : .destructive
                )
            }
        }
        .navigationDestination(isPresented: $reportPush) {
            ReportReasonScreen(messages: messages, peerFirst: peerFirst, peerName: confirmName, confirmed: { reason, evidence in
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
                let result = try await session.api.run(.muteThread, ThreadMuteInput(threadId: threadId, muted: wanted))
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
        pinned = thread.pinned
    }

    private func togglePin(_ now: Bool) async {
        let started = liveContext()
        guard started.userId != nil else { toasts.warn(ThreadPinTopCopy.notReady); return }
        if now {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.unpinThread, PinThreadInput(threadId: threadId))
            }) != nil else { return }
            guard started.accepts(liveContext()) else { return }
            pinned = !now
            toasts.success(GroupDetailsCopy.unpinned)
            await reconcile(started)
        } else {
            guard await perform(session, toasts, { () async throws(APIError) in
                try await session.api.run(.pinThread, PinThreadInput(threadId: threadId))
            }) != nil else { return }
            guard started.accepts(liveContext()) else { return }
            pinned = !now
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
            case .block: _ = try await session.api.run(.blockThread, ThreadActionInput(threadId: threadId))
            case .unblock: _ = try await session.api.run(.unblockThread, ThreadIdInput(threadId: threadId))
            case .report:
                if capabilities.enabled(.reportV3) {
                    _ = try await session.api.run(.reportThread, ThreadActionInput(threadId: threadId, reason: reportReason?.wireValue, evidenceMessageIds: reportEvidence.isEmpty ? nil : Array(reportEvidence.prefix(20))))
                } else {
                    _ = try await session.api.run(.reportThread, ThreadActionInput(threadId: threadId, reason: reportReason?.rawValue))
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
    let peerName: String
    var initial: [String] = []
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
                if messages.isEmpty || !capabilities.enabled(.reportV3) { pending = reason } else { selecting = reason }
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
        .overlay {
            if pending != nil {
                reportCard()
            }
        }
        .navigationDestination(isPresented: Binding(get: { selecting != nil }, set: { if !$0 { selecting = nil } })) {
            if let reason = selecting {
                ReportSelectMessagesScreen(reason: reason, messages: messages, peerFirst: peerFirst, peerName: peerName, initial: initial) { ids in
                    selecting = nil
                    confirmed(reason, ids)
                }
            }
        }
    }

    private func reportCard() -> some View {
        EPConfirmCard(
            title: "Send report?",
            message: DirectActionCopy.message(.report, name: peerFirst, role: .person) ?? "We’ll take a look.",
            actionLabel: "Report",
            cardId: "direct.report.card",
            goId: "direct.report.go",
            backId: "direct.report.back",
            onAction: { if let reason = pending { pending = nil; confirmed(reason, []) } },
            onBack: { pending = nil }
        )
    }
}

private struct ReportSelectMessagesScreen: View {
    let reason: DirectReportReason
    let messages: [ChatMessage]
    let peerFirst: String
    let peerName: String
    var initial: [String] = []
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
            EPPageHeader(title: "Select messages", back: { dismiss() }, subtitle: "\(peerName) · \(reason.rawValue)", titleSize: 28, titleWeight: .bold)
            Text("Select the messages to include in your report.")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .accessibilityIdentifier("direct.reportV3.intro")
                .onAppear {
                    if picked.isEmpty, !initial.isEmpty {
                        picked = initial.filter { id in candidates.contains { $0.id == id } }
                    }
                }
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
                    onBack: { confirming = false },
                    backLabel: DirectActionCopy.cancel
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
    static let vvJumpToMessage = Notification.Name("vv.jumpToMessage")
    static let vvFocusComposer = Notification.Name("vv.focusComposer")
    static let vvPrefillComposer = Notification.Name("vv.prefillComposer")
}

private struct MessageComposer: View, Equatable {
    let threadId: String
    let group: Bool
    let liveContext: @MainActor () -> GroupContext
    let sent: @MainActor () async -> Void
    var canInvite = false
    var people: [ThreadPerson] = []
    var children: Set<String> = []
    var onInvitePlayers: (([String]) -> Void)? = nil
    var quote: MessageQuote? = nil
    var onClearQuote: (() -> Void)? = nil
    var quoteSent: (() -> Void)? = nil
    var showPlus = true
    var resolveSendError: ((APIError) -> String?)? = nil
    var placeholder = "Message"
    var peerFirst = ""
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

    nonisolated static func == (lhs: MessageComposer, rhs: MessageComposer) -> Bool { lhs.threadId == rhs.threadId && lhs.group == rhs.group && lhs.canInvite == rhs.canInvite && lhs.quote == rhs.quote && lhs.showPlus == rhs.showPlus && lhs.placeholder == rhs.placeholder && lhs.peerFirst == rhs.peerFirst }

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
            if let quote {
                MessageQuoteBar(name: quote.name, oneLine: MessageActions.quoteLine(quote)) { onClearQuote?() }
            }
            if let active { picker(active) }
            if mentionInvalid || draft.unverified {
                Text(draft.unverified ? "Replace the draft to remove unverified mentions." : "That person can’t be mentioned.")
                    .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal).padding(.top, 6)
                    .accessibilityIdentifier("conversation.mentionInvalid")
            }
            HStack(alignment: .bottom, spacing: 8) {
                if showPlus {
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
                }
                MultilineField(label: "Message", placeholder: placeholder, text: textBinding, lines: 1...5, doneBar: true, identifier: "conversation.composer", focusRequest: focusRequest,
                requestedSelection: requestedSelection, onTextEdit: editHandler,
                onSelection: selectionHandler, placeholderColor: UIColor(EP.readable),
                onSend: { submit() }, onFocus: { tray = nil; revealLatest() },
                onFocusedTap: { tray = nil; revealLatest() })
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(Color.clear.contentShape(Rectangle()).onTapGesture { focusRequest += 1 })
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
                ChatPlusTray(panel: Binding(get: { trayPanel }, set: { tray = $0 }), threadId: threadId, peerFirst: peerFirst, people: people, children: children, canInvite: canInvite,
                             onInvitePlayers: { onInvitePlayers?($0); tray = nil },
                             onSendLocation: { sendLocation($0) }, onSendContact: { sendContact($0) })
            }
        }
        .task(id: rosterRequest) { await loadRoster(rosterRequest) }
        .onReceive(NotificationCenter.default.publisher(for: .vvChatBlankTap)) { _ in tray = nil }
        .onReceive(NotificationCenter.default.publisher(for: .vvPrefillComposer)) { note in
            guard let info = note.userInfo, (info["threadId"] as? String) == threadId,
                  let text = info["text"] as? String, !text.isEmpty,
                  draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
            draft.replaceUnverified(with: text)
        }
        .onReceive(NotificationCenter.default.publisher(for: .vvFocusComposer)) { note in
            guard (note.object as? String) == threadId else { return }
            tray = nil
            focusRequest += 1
        }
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

    private func sendLocation(_ place: TrayPlace) {
        let body = place.title.isEmpty ? "Shared location" : place.title
        let input = SendMessageInput(threadId: threadId, body: body, location: SharedLocation(lat: place.lat, lng: place.lng, label: place.title.isEmpty ? nil : place.title))
        tray = nil
        Task {
            do throws(APIError) {
                _ = try await session.api.run(.sendMessage, input)
                session.dataChanged()
                await sent()
            } catch {
                fail(error)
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
            do throws(APIError) {
                _ = try await session.api.run(.sendMessage, input)
                session.dataChanged()
                await sent()
            } catch {
                fail(error)
            }
        }
    }

    private func fail(_ error: APIError) {
        session.handle(error)
        if error.isSuperseded { return }
        if let resolve = resolveSendError?(error) { toasts.warn(resolve, seconds: 6) }
        else { toasts.error(error) }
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
            let result: GroupMembership = try await session.api.run(.listThreadMembers, ThreadIdInput(threadId: threadId, mentionPicker: true))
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
                do throws(APIError) {
                    _ = try await session.api.run(.sendMessage, SendMessageInput(threadId: threadId, body: body, quoteOf: quote?.id))
                    session.dataChanged()
                    if draft == snapshot { draft = MentionDraft() }
                    quoteSent?()
                    await sent()
                } catch {
                    fail(error)
                }
                return
            }
            guard started.accepts(context, cancelled: Task.isCancelled) else { return }
            do throws(APIError) {
                _ = try await session.api.run(.sendMessage, SendMessageInput(threadId: threadId, body: body, mentions: refs.isEmpty ? nil : refs, mentionSpans: spans.isEmpty ? nil : spans, quoteOf: quote?.id))
                guard started.accepts(context, cancelled: Task.isCancelled) else { return }
                if draft == snapshot { draft = MentionDraft() }
                mentionInvalid = false
                session.dataChanged()
                quoteSent?()
                await sent()
            } catch {
                guard started.accepts(context, cancelled: Task.isCancelled) else { return }
                if error.reason == "mention_invalid" || error.code == "mention_invalid" {
                    mentionInvalid = true
                } else {
                    fail(error)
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
    let listed: [MessageThread] = (try? await session.api.allPages(.listThreads, NoInput())) ?? []
    let match = listed.first(where: { $0.id == thread.id })
    if EventDetailsLink.showsList(thread: thread, listedSessionId: match?.sessionId, coachSide: coachSide) { return nil }
    var sid = thread.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines)
    if sid == nil || sid?.isEmpty == true { sid = thread.nextOccurrenceSessionId?.trimmingCharacters(in: .whitespacesAndNewlines) }
    if sid == nil || sid?.isEmpty == true, let perDate = match?.sessionId?.trimmingCharacters(in: .whitespacesAndNewlines), !perDate.isEmpty { sid = perDate }
    guard let sid, !sid.isEmpty,
          let view: SessionView = try? await session.api.run(.getCoachSession, SessionIdInput(sessionId: sid)) else { return nil }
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
