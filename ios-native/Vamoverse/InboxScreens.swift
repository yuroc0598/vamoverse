import SwiftUI
import VamoKit

struct MessagesScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var filter: ChatFilter = .all
    @State private var query = ""
    @State private var search: SearchState = .idle
    @State private var searchGate = ChatSearchGate()
    @State private var deleting: MessageThread?

    struct Data: Sendable {
        let threads: [MessageThread]
        let requests: ConnectionRequests?
        let coaches: [MyCoach]
        let offerings: [Offering]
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
                Section { chips(requestCount: data.requests?.incoming.count ?? 0) }
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                    .listRowBackground(Color.clear)
                if data.requests == nil {
                    Text("Requests didn’t load. Pull to refresh.").font(.caption).foregroundStyle(.secondary).accessibilityIdentifier("chat.requestsFailed")
                }
                if !trimmed.isEmpty {
                    searchSections
                } else if filter == .requests {
                    requestSections(data.requests)
                } else {
                    threadSections(ChatList.sections(data.threads, filter: filter))
                    if filter == .all { startSections(data) }
                }
            }
            .listStyle(.insetGrouped)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search")
            .task(id: trimmed) { await runSearch() }
            .onChange(of: session.dataVersion) { _, _ in if !trimmed.isEmpty { Task { await runSearch(quiet: true) } } }
            .onChange(of: data.requests?.incoming.count ?? 0) { _, count in if count == 0 && filter == .requests { filter = .all } }
            .alert(deleting.map(ChatList.deleteTitle) ?? "", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), presenting: deleting) { thread in
                Button("Delete", role: .destructive) { Task { await hide(thread) } }
                Button("Back", role: .cancel) {}
            } message: { thread in
                Text(ChatList.deleteMessage(thread))
            }
            .refreshable { await reload() }
        }
        .navigationTitle("Chat")
    }

    private func chips(requestCount: Int) -> some View {
        HStack(spacing: 8) {
            ForEach(ChatList.filters(requestCount: requestCount), id: \.filter) { chip in
                Button { filter = chip.filter } label: {
                    Text(chip.label).font(.subheadline.weight(.medium)).padding(.horizontal, 14).frame(minHeight: 44)
                        .background(filter == chip.filter ? Color.accentColor : Color(.secondarySystemFill), in: Capsule())
                        .foregroundStyle(filter == chip.filter ? Color.white : Color.primary)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(filter == chip.filter ? .isSelected : [])
                .accessibilityIdentifier("chat.filter.\(chip.filter.rawValue)")
            }
            Spacer(minLength: 0)
        }
    }

    @ViewBuilder private func threadSections(_ sections: ChatSections) -> some View {
        if sections.isEmpty {
            Text(filter == .groups ? "No groups yet." : "No chats yet.").foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24)
                .accessibilityIdentifier("chat.empty")
        }
        if !sections.live.isEmpty {
            Section { ForEach(sections.live) { threadRow($0) } }
        }
        if !sections.past.isEmpty {
            Section("Past") { ForEach(sections.past) { threadRow($0) } }
        }
    }

    private func threadRow(_ thread: MessageThread) -> some View {
        return NavigationLink(value: AppLink.conversation(id: thread.id)) {
            HStack(alignment: .center, spacing: 12) {
                ChatAvatar(thread: thread)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(thread.title).fontWeight(thread.unread > 0 ? .bold : .medium).lineLimit(1)
                        if thread.muted { Image(systemName: "bell.slash.fill").font(.caption).foregroundStyle(.secondary).accessibilityLabel("Muted") }
                    }
                    Text(ChatList.subtitle(thread)).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 4) {
                    if let at = thread.lastMessageAt { Text(VamoFormat.dateTime(at, timeZone: defaultTimeZone)).font(.caption).foregroundStyle(.secondary) }
                    if thread.unread > 0 {
                        Text("\(thread.unread)").font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 7).padding(.vertical, 2).background(Color.accentColor, in: Capsule())
                    }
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
                Text("Nothing found.").foregroundStyle(.secondary).frame(maxWidth: .infinity).accessibilityIdentifier("chat.searchEmpty")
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

    @ViewBuilder private func requestSections(_ requests: ConnectionRequests?) -> some View {
        if let requests {
            if requests.incoming.isEmpty && requests.outgoing.isEmpty {
                Text("No requests.").foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.vertical, 24).accessibilityIdentifier("chat.requestsEmpty")
            }
            if !requests.incoming.isEmpty {
                Section("Requests") {
                    ForEach(requests.incoming) { request in
                        HStack(spacing: 12) {
                            Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(request.person.name).fontWeight(.medium)
                                Text([request.person.roleLabel, request.person.city].compactMap { $0 }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                                if let note = request.note, !note.isEmpty { Text(note).font(.subheadline).lineLimit(3) }
                            }
                        }
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("chat.request.\(request.requestId)")
                    }
                }
            }
            if !requests.outgoing.isEmpty {
                Section("Sent") {
                    ForEach(requests.outgoing) { request in
                        HStack(spacing: 12) {
                            Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(request.person.name).fontWeight(.medium)
                                Text("Waiting").font(.subheadline).foregroundStyle(.secondary)
                            }
                        }
                        .frame(minHeight: 44)
                    }
                }
            }
        }
    }

    @ViewBuilder private func startSections(_ data: Data) -> some View {
        if !data.offerings.isEmpty {
            Section("Message a whole series") {
                ForEach(data.offerings) { offering in
                    Button { Task { await start(StartThreadInput(offeringId: offering.id)) } } label: { Label(offering.label ?? offering.title, systemImage: "message") }
                }
            }
        }
        if !data.coaches.isEmpty {
            Section("Message a coach") {
                ForEach(data.coaches) { coach in
                    Button { Task { await start(StartThreadInput(providerId: coach.providerId)) } } label: { Label(coach.name, systemImage: "message") }
                }
            }
        }
    }

    private func load() async throws(APIError) -> Data {
        let threads = try await session.api.run(.messagesThreads)
        let requests = try? await session.api.run(.connectionsRequests)
        let coaches = try await session.api.run(.coachesMine)
        let offerings = isProvider ? try await session.api.run(.offeringsList) : []
        return Data(threads: threads, requests: requests, coaches: coaches, offerings: offerings)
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
        await start(target)
    }

    private func start(_ target: StartThreadInput) async {
        if let started = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.messagesStart, target) }) {
            navigator.open(.conversation(id: started.threadId), isProvider: isProvider)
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
