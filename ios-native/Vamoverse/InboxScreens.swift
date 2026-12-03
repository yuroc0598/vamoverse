import SwiftUI
import VamoKit

struct MessagesScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var query = ""
    @State private var search: SearchState = .idle
    @State private var searchGate = ChatSearchGate()
    @State private var deleting: MessageThread?
    @State private var showRequests = false
    @State private var requests: RequestsModel?
    @State private var handoff = RequestsHandoff()
    @State private var showNewMessage = false

    struct Data: Sendable {
        let threads: [MessageThread]
        let requests: ConnectionRequests?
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
        Loaded(load: load) { data, reload in
            List {
                requestsRow(data.requests)
                if !trimmed.isEmpty {
                    searchSections
                } else {
                    threadSections(ChatList.sections(data.threads))
                }
                requestedSection(ChatList.requested(data.requests))
            }
            .listStyle(.plain)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
            .onAppear { openHandoff() }
            .task(id: trimmed) { await runSearch() }
            .onChange(of: session.dataVersion) { _, _ in if !trimmed.isEmpty { Task { await runSearch(quiet: true) } } }
            .alert(deleting.map(ChatList.deleteTitle) ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { thread in
                Button("Delete", role: .destructive) { Task { await hide(thread) } }
                Button("Back", role: .cancel) {}
            } message: { thread in
                Text(ChatList.deleteMessage(thread))
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Chat")
        .toolbar { ToolbarItem(placement: .topBarTrailing) { plusMenu } }
        .navigationDestination(isPresented: $showRequests) {
            if let requests { RequestsListScreen(model: requests) }
        }
        .onChange(of: showRequests) { _, shown in
            requests?.setShown(shown)
            if !shown { handoff.markPopped(generation: handoff.pending?.generation ?? -1) }
            requests?.checkPresence(session)
        }
        .onChange(of: navigator.selected) { _, _ in requests?.checkPresence(session) }
        .onChange(of: session.account?.userId) { _, _ in requests?.checkPresence(session) }
        .onChange(of: requests?.leavingWith) { _, pending in if let pending { leaveRequests(pending) } }
        .onChange(of: requests?.presence) { _, presence in if let presence { requestsPresenceChanged(presence) } }
        .onDisappear {
            requests?.checkPresence(session)
            if !showRequests { handoff.cancel() }
        }
        .navigationDestination(isPresented: $showNewMessage) { NewMessageScreen { threadId in open(threadId, closing: $showNewMessage) } }
    }

    private var plusMenu: some View {
        Menu {
            ForEach(ChatPlusItem.items(), id: \.label) { item in
                Button { showNewMessage = true } label: { Label(item.label, systemImage: "bubble.left") }
            }
        } label: {
            Image(systemName: "plus").frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel("Add")
        .accessibilityIdentifier("chat.plus")
    }

    private func requestsRow(_ requests: ConnectionRequests?) -> some View {
        Button { beginRequests() } label: {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(Color.accentColor.opacity(0.15))
                    Image(systemName: "person.2.fill").foregroundStyle(Color.accentColor)
                }
                .frame(width: 44, height: 44)
                .accessibilityHidden(true)
                Text(ChatList.requestsTitle(count: requests.map { $0.incoming.count })).fontWeight(.medium).foregroundStyle(.primary)
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat.requests")
    }

    @ViewBuilder private func threadSections(_ sections: ChatSections) -> some View {
        if sections.isEmpty {
            Text(ChatList.emptyText(searching: false)).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                .listRowSeparator(.hidden).accessibilityIdentifier("chat.empty")
        }
        if !sections.live.isEmpty {
            Section { ForEach(sections.live) { threadRow($0) } }
        }
        if !sections.past.isEmpty {
            Section("Past") { ForEach(sections.past) { threadRow($0) } }
        }
    }

    @ViewBuilder private func requestedSection(_ rows: [ChatList.RequestedRow]) -> some View {
        if !rows.isEmpty {
            Section(ChatList.requestedHeader) {
                ForEach(rows) { row in
                    HStack(spacing: 12) {
                        Avatar(name: row.name, photoUrl: row.photoUrl, size: 44)
                        Text(row.name).fontWeight(.medium).lineLimit(1)
                        Spacer(minLength: 0)
                        Text(ChatList.waiting).font(.subheadline).foregroundStyle(.secondary)
                    }
                    .frame(minHeight: 44)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("chat.requested.\(row.id)")
                }
            }
        }
    }

    private func threadRow(_ thread: MessageThread) -> some View {
        NavigationLink(value: AppLink.conversation(id: thread.id)) {
            HStack(alignment: .center, spacing: 12) {
                ZStack(alignment: .topTrailing) {
                    ChatAvatar(thread: thread)
                    if let badge = ChatList.unreadBadge(thread) {
                        Text(badge).font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2).background(Color.accentColor, in: Capsule()).offset(x: 6, y: -4)
                            .accessibilityLabel("\(thread.unread) unread")
                    } else if ChatList.showsUnreadDot(thread) {
                        Circle().fill(Color.accentColor).frame(width: 10, height: 10).offset(x: 3, y: -2).accessibilityLabel("Unread")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(thread.title).fontWeight(thread.unread > 0 ? .bold : .medium).lineLimit(1)
                    Text(ChatList.preview(thread)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 4) {
                    if let at = thread.lastMessageAt { Text(VamoFormat.dateTime(at, timeZone: defaultTimeZone)).font(.caption).foregroundStyle(.secondary) }
                    if thread.muted { Image(systemName: "bell.slash.fill").font(.caption).foregroundStyle(.secondary).accessibilityLabel("Muted") }
                }
            }
            .frame(minHeight: 44)
        }
        .accessibilityIdentifier("chat.row.\(thread.id)")
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if let right = ChatList.rightSwipe(thread) {
                Button(right.label) { Task { await apply(right, to: thread) } }.tint(.blue).accessibilityIdentifier("chat.swipe.\(right.label.lowercased())")
            }
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if let left = ChatList.leftSwipe(thread) {
                Button(left.label, role: left == .delete ? .destructive : nil) { Task { await apply(left, to: thread) } }
                    .tint(left == .delete ? .red : .gray).accessibilityIdentifier("chat.swipe.\(left.label.lowercased())")
            }
        }
    }

    @ViewBuilder private var searchSections: some View {
        switch search {
        case .idle, .loading:
            HStack(spacing: 8) { ProgressView(); Text("Searching…").foregroundStyle(.secondary) }.frame(maxWidth: .infinity).accessibilityIdentifier("chat.searching")
        case .failed:
            VStack(alignment: .leading, spacing: 6) {
                Text("Couldn’t search. Try again.").font(.subheadline.weight(.medium))
                Button("Try again") { Task { await runSearch() } }.buttonStyle(.bordered)
            }
            .accessibilityIdentifier("chat.searchFailed")
        case .done(let result):
            if result.threads.isEmpty && result.people.isEmpty {
                Text(ChatList.emptyText(searching: true)).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                    .listRowSeparator(.hidden).accessibilityIdentifier("chat.searchEmpty")
            }
            if !result.threads.isEmpty { Section { ForEach(result.threads) { threadRow($0) } } }
            if !result.people.isEmpty {
                Section("People") {
                    ForEach(result.people) { person in
                        Button { Task { await start(person) } } label: {
                            HStack(spacing: 12) {
                                Avatar(name: person.name, photoUrl: nil, size: 44)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(person.name).fontWeight(.medium).foregroundStyle(.primary)
                                    Text("@\(person.username)").font(.subheadline).foregroundStyle(.secondary)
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
        return Data(threads: threads, requests: requests)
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

    private func beginRequests() {
        guard let userId = session.account?.userId else { return }
        let model = RequestsModel()
        model.start(userId: userId, signInGeneration: session.signInGeneration, navigator: navigator)
        requests = model
        handoff.cancel()
        showRequests = true
    }

    private func leaveRequests(_ pending: RequestsHandoff.Pending) {
        handoff.adopt(pending)
        handoff.requestPop(generation: pending.generation)
        showRequests = false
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

struct RequestsListScreen: View {
    let model: RequestsModel
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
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
        .navigationDestination(item: $selected) { id in RequestDetailScreen(model: model, requestId: id) }
        .onChange(of: model.board.incoming.map(\.requestId)) { _, ids in
            if let id = selected, !ids.contains(id), !model.board.wasAnsweredHere(id) { selected = nil }
        }
        .task { await model.load(session) }
        .onDisappear { model.checkPresence(session) }
    }

    private var list: some View {
        List {
            if model.board.incoming.isEmpty {
                Text(RequestsCopy.empty).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                    .listRowSeparator(.hidden).accessibilityIdentifier("requests.empty")
            }
            ForEach(model.board.incoming) { request in
                HStack(alignment: .center, spacing: 12) {
                    Button { selected = request.requestId } label: {
                        HStack(alignment: .top, spacing: 12) {
                            Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(request.person.name).fontWeight(.medium).foregroundStyle(.primary)
                                if let note = request.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                                else { Text(RequestsList.detail(request.person)).font(.subheadline).foregroundStyle(.secondary) }
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("requests.row.\(request.requestId)")
                    actionButtons(request.requestId)
                }
            }
        }
        .listStyle(.plain)
        .refreshable { await model.load(session, quiet: true) }
    }

    private func actionButtons(_ id: String) -> some View {
        let busy = model.board.isBusy(id)
        return HStack(spacing: 8) {
            Button(RequestsCopy.accept) { model.answer(.accept, id, session: session, toasts: toasts) }
                .buttonStyle(.borderedProminent).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("requests.accept.\(id)")
            Button(RequestsCopy.decline) { model.answer(.decline, id, session: session, toasts: toasts) }
                .buttonStyle(.bordered).frame(minHeight: 44).disabled(busy).accessibilityIdentifier("requests.decline.\(id)")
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
                            Text(RequestsList.detail(request.person)).font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    if let note = request.note, !note.isEmpty {
                        Text(note).padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color(.secondarySystemFill), in: RoundedRectangle(cornerRadius: 14)).accessibilityIdentifier("request.note")
                    }
                    let busy = model.board.isBusy(requestId) || model.board.wasAnsweredHere(requestId)
                    HStack(spacing: 12) {
                        Button { model.answer(.accept, requestId, session: session, toasts: toasts) } label: { Text(RequestsCopy.accept).frame(maxWidth: .infinity) }
                            .buttonStyle(.borderedProminent).disabled(busy).accessibilityIdentifier("request.accept")
                        Button { model.answer(.decline, requestId, session: session, toasts: toasts) } label: { Text(RequestsCopy.decline).frame(maxWidth: .infinity) }
                            .buttonStyle(.bordered).disabled(busy).accessibilityIdentifier("request.decline")
                    }
                    .controlSize(.large)
                } else {
                    Text(RequestsCopy.gone).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 40).accessibilityIdentifier("request.gone")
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
    let opened: (String) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts

    var body: some View {
        Loaded(load: { () async throws(APIError) in NewMessage.entries(try await session.api.run(.messagesContacts)) }) { entries, reload in
            List {
                if entries.isEmpty {
                    Text(NewMessage.emptyText).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                        .listRowSeparator(.hidden).accessibilityIdentifier("newmessage.empty")
                }
                ForEach(entries) { contact in
                    Button { Task { await start(contact) } } label: {
                        HStack(spacing: 12) {
                            Avatar(name: contact.label, photoUrl: nil, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(contact.label).fontWeight(.medium).foregroundStyle(.primary).lineLimit(2)
                                Text("@\(contact.username)").font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                        }
                        .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("newmessage.row.\(contact.username)")
                }
            }
            .listStyle(.plain)
            .refreshable { await reload() }
        }
        .navigationTitle("New message")
        .navigationBarTitleDisplayMode(.inline)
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

    var body: some View {
        if ChatList.usesGeneratedAvatar(thread) {
            ZStack {
                Circle().fill(Color(hue: ChatList.avatarHue(thread.id), saturation: 0.3, brightness: 0.92))
                Text(ChatList.initials(thread.title)).font(.system(size: size * 0.36, weight: .semibold)).foregroundStyle(Color(hue: ChatList.avatarHue(thread.id), saturation: 0.6, brightness: 0.45))
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
        } else {
            Avatar(name: thread.title, photoUrl: thread.photoUrl, size: size)
        }
    }
}

struct ConversationScreen: View {
    let threadId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var conversation: Conversation?
    @State private var failed: APIError?

    var body: some View {
        Group {
            if let conversation {
                VStack(spacing: 0) {
                    ScrollViewReader { proxy in
                        ScrollView {
                            LazyVStack(spacing: 8) {
                                if conversation.messages.isEmpty { Text("Say hello 👋").foregroundStyle(.secondary).padding(.top, 40) }
                                ForEach(conversation.messages) { bubble($0) }
                                Color.clear.frame(height: 1).id("bottom")
                            }
                            .padding()
                        }
                        .onAppear { proxy.scrollTo("bottom") }
                        .onChange(of: conversation.messages.count) { _, _ in withAnimation { proxy.scrollTo("bottom") } }
                    }
                    MessageComposer(threadId: threadId) { await refresh() }.equatable()
                }
                .navigationTitle(conversation.thread.displayTitle)
            } else if let failed {
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
            } else {
                ProgressView()
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .task {
            while !Task.isCancelled {
                await refresh()
                try? await Task.sleep(for: .seconds(5))
            }
        }
    }

    private func bubble(_ message: ChatMessage) -> some View {
        VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
            if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(.secondary) }
            Text(message.body)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .foregroundStyle(message.mine ? Color.white : Color.primary)
                .background(message.mine ? Color.accentColor : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
    }

    private func refresh() async {
        do {
            let fresh = try await session.api.run(.messagesRead, ThreadIdInput(threadId: threadId))
            if fresh != conversation { conversation = fresh }
            if failed != nil { failed = nil }
        } catch {
            session.handle(error)
            if conversation == nil { failed = error }
        }
    }
}

private struct MessageComposer: View, Equatable {
    let threadId: String
    let sent: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var draft = ""
    @State private var sending = false
    @State private var focusRequest = 0

    nonisolated static func == (lhs: MessageComposer, rhs: MessageComposer) -> Bool { lhs.threadId == rhs.threadId }

    var body: some View {
        HStack(alignment: .bottom, spacing: 8) {
            MultilineField(label: "Message", placeholder: "Message", text: $draft, lines: 1...5, doneBar: false, identifier: "conversation.composer", focusRequest: focusRequest)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 18).strokeBorder(.quaternary))
            Button {
                endEditingThen {
                    send()
                    focusRequest += 1
                }
            } label: { Image(systemName: "arrow.up.circle.fill").font(.title) }
                .disabled(sending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .accessibilityLabel("Send")
        }
        .padding(.horizontal).padding(.vertical, 8)
        .background(.bar)
    }

    private func send() {
        let body = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return }
        sending = true
        Task {
            defer { sending = false }
            if await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesSend, SendMessageInput(threadId: threadId, body: body)) }) != nil {
                draft = ""
                await sent()
            }
        }
    }
}
