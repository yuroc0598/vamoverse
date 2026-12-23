import SwiftUI
import VamoKit

private enum ChatSearchPush: Hashable {
    case hit(String)
}

struct ChatSearchScreen: View {
    let threadId: String
    let context: @MainActor () -> GroupContext
    let backToChat: () -> Void
    @Environment(SessionStore.self) private var session
    @State private var draft = ""
    @State private var phase: ChatSearchPhase = .idle
    @State private var submitted = ""
    @State private var gate = LatestReadGate()
    @State private var loadedFor: GroupContext?
    @State private var push: ChatSearchPush?
    @FocusState private var focused: Bool

    var body: some View { chatBody.chatScreen() }

    @ViewBuilder private var chatBody: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ChatSearchCopy.title, back: { backToChat() })
        }) {
            List {
            Section {
                Text(ChatSearchCopy.menu).font(.footnote.weight(.medium)).epText(.secondary)
                    .accessibilityHidden(true)
                EPFieldBox(size: .auth, focused: focused) {
                    TextField(ChatSearchCopy.placeholder, text: $draft, prompt: Text(ChatSearchCopy.placeholder).foregroundStyle(SagePaint.secondaryText))
                        .focused($focused)
                        .submitLabel(.search)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .frame(minHeight: 44)
                        .onSubmit { Task { await search() } }
                        .accessibilityIdentifier("chatsearch.field")
                }
                Button(ChatSearchCopy.submit) { focused = false; Task { await search() } }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(ChatSearch.query(draft) == nil || phase == .loading)
                    .accessibilityIdentifier("chatsearch.submit")
            }
            .listRowSeparator(.hidden)
            content
        }
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(item: $push) { push in
            switch push {
            case .hit(let messageId):
                SearchHitWindowScreen(threadId: threadId, messageId: messageId, context: context, backToChat: backToChat)
            }
        }
        .onChange(of: context()) { _, _ in push = nil; clearIfStale() }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .idle:
            Section { Text(ChatSearchCopy.idle).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("chatsearch.idle").listRowSeparator(.hidden) }
        case .loading:
            Section { HStack(spacing: 8) { ProgressView(); Text(ChatSearchCopy.searching).foregroundStyle(SagePaint.secondaryText) }.accessibilityIdentifier("chatsearch.loading") }
        case .failed:
            Section {
                Text(ChatSearchCopy.failed).accessibilityIdentifier("chatsearch.failed")
                Button(ChatSearchCopy.tryAgain) { Task { await search() } }.frame(minHeight: 44)
            }
        case .unavailable:
            Section {
                Text(ChatSearchCopy.unavailable).accessibilityIdentifier("chatsearch.unavailable")
                Button(ChatSearchCopy.backToChat) { backToChat() }.frame(minHeight: 44).accessibilityIdentifier("chatsearch.back")
            }
        case .results(let hits, let next, let more):
            if hits.isEmpty {
                Section { Text(ChatSearchCopy.none).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("chatsearch.none") }
            } else {
                Section {
                    ForEach(hits) { hit in
                        Button { push = .hit(hit.messageId) } label: {
                            LocalPushLabel {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(hit.displayText).fixedSize(horizontal: false, vertical: true)
                                    Text(ChatSearchCopy.line(for: hit, when: VamoFormat.dateTime(hit.sentAt, timeZone: defaultTimeZone))).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                .frame(minHeight: 44, alignment: .leading)
                                .accessibilityElement(children: .combine)
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("chatsearch.hit")
                    }
                    if more == .failed { Text(ChatSearchCopy.moreFailed).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("chatsearch.moreFailed") }
                    if next != nil {
                        Button(more == .failed ? ChatSearchCopy.tryAgain : ChatSearchCopy.more) { Task { await loadMore() } }
                            .frame(minHeight: 44)
                            .disabled(more == .loading)
                            .accessibilityIdentifier("chatsearch.more")
                    }
                }
            }
        }
    }

    private func search() async {
        guard let q = ChatSearch.query(draft) else { return }
        let started = context()
        guard started.userId != nil else { return }
        let sequence = gate.begin()
        submitted = q
        phase = .loading
        do throws(APIError) {
            let page = try await session.api.run(.searchMessages, ChatThreadSearchInput(threadId: threadId, q: q))
            guard gate.isNewest(sequence), started.accepts(context()) else { return }
            loadedFor = started
            phase = .results(hits: page.items, next: page.next, more: .idle)
        } catch {
            guard gate.isNewest(sequence), started.accepts(context()) else { return }
            session.handle(error)
            phase = ChatSearch.failure(error)
        }
    }

    private func loadMore() async {
        guard case .results(let hits, let cursor?, let state) = phase, state != .loading else { return }
        let started = context()
        guard started.userId != nil else { return }
        let sequence = gate.begin()
        phase = .results(hits: hits, next: cursor, more: .loading)
        do throws(APIError) {
            let page = try await session.api.run(.searchMessages, ChatThreadSearchInput(threadId: threadId, q: submitted, after: cursor))
            guard gate.isNewest(sequence), started.accepts(context()) else { return }
            phase = .results(hits: ChatSearch.appended(hits, page), next: page.next, more: .idle)
        } catch {
            guard gate.isNewest(sequence), started.accepts(context()) else { return }
            session.handle(error)
            phase = ChatSearch.moreFailed(hits: hits, next: cursor, error: error)
        }
    }

    private func clearIfStale() {
        guard let loaded = loadedFor, !loaded.accepts(context()) else { return }
        phase = .idle
        draft = ""
        submitted = ""
        loadedFor = nil
    }
}

struct SearchHitWindowScreen: View {
    let threadId: String
    let messageId: String
    let context: @MainActor () -> GroupContext
    let backToChat: () -> Void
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
                VStack(spacing: 12) {
                    if failed.status == 404 || failed.status == 403 {
                        ContentUnavailableView(ChatSearchCopy.hitUnavailable, systemImage: "exclamationmark.triangle")
                    } else {
                        ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle", description: Text(failed.message))
                    }
                    Button(ChatSearchCopy.backToChat) { backToChat() }
                        .frame(minHeight: 44)
                        .accessibilityIdentifier("chatsearch.hit.back")
                }
            } else {
                ProgressView()
            }
        }
        .navigationTitle(ChatSearchCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: context()) { await load() }
    }

    private func bubble(_ message: ChatMessage, anchor: Bool) -> some View {
        VStack(alignment: message.mine ? .trailing : .leading, spacing: 2) {
            if !message.mine { Text(message.senderName).font(.caption).foregroundStyle(EP.ink) }
            Text(message.displayText)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(message.mine ? Color.accentColor.opacity(0.18) : SagePaint.bubble, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(anchor ? Color.accentColor : Color.clear, lineWidth: 2))
        }
        .frame(maxWidth: .infinity, alignment: message.mine ? .trailing : .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(anchor ? "searchhit.anchor" : "searchhit.message")
    }

    private func load() async {
        let started = context()
        guard started.userId != nil else { return }
        do throws(APIError) {
            let fresh = try await session.api.run(.openSearchHit, OpenSearchHitInput(threadId: threadId, messageId: messageId))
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
