import SwiftUI
import VamoKit

struct NewGroupScreen: View {
    let opened: (String) -> Void
    let cancelled: () -> Void
    @Environment(SessionStore.self) private var session
    @State private var draft: NewGroupDraft
    @FocusState private var nameFocused: Bool

    init(scope: NewGroupScope, opened: @escaping (String) -> Void, cancelled: @escaping () -> Void) {
        self.opened = opened
        self.cancelled = cancelled
        _draft = State(initialValue: NewGroupDraft(scope: scope, requestId: Self.makeRequestId()))
    }

    private static func makeRequestId() -> String { "ng-" + UUID().uuidString.lowercased() }

    private func currentScope() -> NewGroupScope {
        NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
    }

    var body: some View {
        Group {
            switch draft.step {
            case .picker: picker
            case .name: namePage
            }
        }
        .navigationTitle(draft.step == .picker ? AdultGroupCopy.pickerTitle : AdultGroupCopy.nameTitle)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(draft.step == .name)
        .toolbar {
            if draft.step == .name {
                ToolbarItem(placement: .topBarLeading) {
                    Button { draft.back() } label: { Image(systemName: "chevron.backward").frame(minWidth: 44, minHeight: 44) }
                        .disabled(draft.isCreating)
                        .accessibilityLabel("Back")
                        .accessibilityIdentifier("newgroup.back")
                }
            }
        }
        .safeAreaInset(edge: .bottom) { actionBar }
        .task { await loadPeople() }
        .onChange(of: draft.needsReview) { _, needs in if needs { Task { await loadPeople() } } }
        .onChange(of: session.account?.userId) { _, _ in dropIfStale() }
        .onChange(of: session.signInGeneration) { _, _ in dropIfStale() }
        .onChange(of: session.confirmedGeneration) { _, _ in dropIfStale() }
    }

    private func dropIfStale() {
        guard !draft.accepts(currentScope()) else { return }
        draft.cancel()
        cancelled()
    }

    private var picker: some View {
        List {
            if let text = draft.noticeText {
                notice(text)
            }
            switch draft.load {
            case .loading:
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24).listRowSeparator(.hidden)
                    .accessibilityIdentifier("newgroup.loading")
            case .unavailable:
                Text(AdultGroupCopy.unavailable).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                    .listRowSeparator(.hidden).accessibilityIdentifier("newgroup.unavailable")
            case .failed:
                VStack(spacing: 12) {
                    Text(AdultGroupCopy.loadFailed).foregroundStyle(SagePaint.secondaryText)
                    Button(AdultGroupCopy.retry) { Task { await loadPeople() } }.accessibilityIdentifier("newgroup.loadRetry")
                }
                .frame(maxWidth: .infinity).padding(.vertical, 24).listRowSeparator(.hidden)
            case .ready:
                if draft.isEmptyList {
                    Text(AdultGroupCopy.empty).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                        .listRowSeparator(.hidden).accessibilityIdentifier("newgroup.empty")
                }
                ForEach(draft.people) { person in personRow(person) }
            }
        }
        .listStyle(.plain)
    }

    private func personRow(_ person: AdultGroupPerson) -> some View {
        let chosen = draft.isSelected(person.userId)
        return Button { draft.toggle(person.userId) } label: {
            HStack(spacing: 12) {
                Avatar(name: person.name, photoUrl: person.photoUrl, size: 44)
                VStack(alignment: .leading, spacing: 2) {
                    Text(person.name).fontWeight(.medium).foregroundStyle(.primary).lineLimit(2)
                    if let username = person.username, !username.isEmpty {
                        Text("@\(username)").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(chosen ? Color.accentColor : Color.secondary)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(draft.isLocked)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityIdentifier("newgroup.row.\(person.userId)")
    }

    private var namePage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(AdultGroupCopy.selected(draft.selectedCount)).font(.subheadline.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("newgroup.count")
                    ForEach(draft.selectedPeople) { person in
                        HStack(spacing: 12) {
                            Avatar(name: person.name, photoUrl: person.photoUrl, size: 32)
                            Text(person.name).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(AdultGroupCopy.groupNameLabel).font(.subheadline.weight(.semibold))
                    TextField(AdultGroupCopy.groupNameLabel, text: Binding(get: { draft.name }, set: { draft.setName($0) }))
                        .textFieldStyle(.roundedBorder)
                        .focused($nameFocused)
                        .submitLabel(.done)
                        .disabled(draft.isLocked)
                        .accessibilityLabel(AdultGroupCopy.groupNameLabel)
                        .accessibilityIdentifier("newgroup.name")
                    if draft.nameTooLong {
                        Text(AdultGroupCopy.nameTooLong).font(.caption).foregroundStyle(SagePaint.error)
                    }
                }
                if let text = draft.noticeText {
                    notice(text)
                }
            }
            .padding()
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func notice(_ text: String) -> some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(draft.isUncertain ? Color.primary : SagePaint.error)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .listRowSeparator(.hidden)
            .accessibilityIdentifier("newgroup.notice")
    }

    private var actionBar: some View {
        HStack(spacing: 12) {
            Button(AdultGroupCopy.cancel) { cancel() }
                .accessibilityIdentifier("newgroup.cancel")
            Spacer(minLength: 0)
            if draft.isCreating {
                ProgressView().accessibilityIdentifier("newgroup.creating")
            }
            switch draft.step {
            case .picker:
                Button(AdultGroupCopy.continueLabel) { draft.continueToName() }
                    .buttonStyle(.borderedProminent)
                    .disabled(!draft.canContinue)
                    .accessibilityIdentifier("newgroup.continue")
            case .name:
                if draft.isUncertain {
                    Button(AdultGroupCopy.retry) { retry() }
                        .buttonStyle(.borderedProminent)
                        .accessibilityIdentifier("newgroup.retry")
                } else {
                    Button(AdultGroupCopy.createLabel) { create() }
                        .buttonStyle(.borderedProminent)
                        .disabled(!draft.canCreate)
                        .accessibilityIdentifier("newgroup.create")
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .frame(minHeight: 44)
        .background(.bar)
    }

    private func cancel() {
        draft.cancel()
        cancelled()
    }

    private func create() {
        guard let payload = draft.beginCreate(newRequestId: Self.makeRequestId) else { return }
        nameFocused = false
        Task { await send(payload) }
    }

    private func retry() {
        guard let payload = draft.retryUncertain() else { return }
        Task { await send(payload) }
    }

    private func bound() -> @Sendable () async -> Bool {
        let started = draft.scope
        let session = session
        return { await MainActor.run { started.accepts(NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)) } }
    }

    private func send(_ payload: NewGroupInput) async {
        let stillCurrent = bound()
        let result: Result<NewGroupResult, APIError>
        do throws(APIError) {
            result = .success(try await session.api.runBound(.messagesNewGroup, payload, stillCurrent: stillCurrent))
        } catch {
            result = .failure(error)
        }
        let outcome = draft.finish(result, current: currentScope())
        switch outcome {
        case .opened(let threadId):
            session.dataChanged()
            opened(threadId)
        case .failed(let failure):
            if failure == .signedOut, case .failure(let error) = result { session.handle(error) }
        case .abandoned, .ignored, .notSent:
            break
        }
    }

    private func loadPeople() async {
        guard draft.load != .ready || draft.needsReview else { return }
        let stillCurrent = bound()
        let result: Result<[AdultGroupPerson], APIError>
        do throws(APIError) {
            result = .success(try await session.api.runBound(.messagesNewGroupPeople, NoInput(), stillCurrent: stillCurrent).people)
        } catch {
            result = .failure(error)
        }
        guard draft.accepts(currentScope()) else { return }
        if case .failure(let error) = result, error.isSuperseded { return }
        if case .failure(let error) = result, AdultGroupFailure.classify(error) == .signedOut { session.handle(error) }
        draft.peopleLoaded(result)
    }
}
