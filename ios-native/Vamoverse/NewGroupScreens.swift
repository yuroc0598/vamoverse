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

    init(scope: NewGroupScope, fixedUserIds: Set<String>, opened: @escaping (String) -> Void, cancelled: @escaping () -> Void) {
        self.opened = opened
        self.cancelled = cancelled
        _draft = State(initialValue: NewGroupDraft(scope: scope, requestId: Self.makeRequestId(), fixedUserIds: fixedUserIds))
    }

    private static func makeRequestId() -> String { "ng-" + UUID().uuidString.lowercased() }

    private func currentScope() -> NewGroupScope {
        NewGroupScope.live(userId: session.account?.userId, signInGeneration: session.signInGeneration, confirmedGeneration: session.confirmedGeneration)
    }

    var body: some View {
        Group {
            switch draft.step {
            case .picker:
                EPPageScreen(title: AdultGroupCopy.pickerTitle, header: {
                    EPPageHeader(title: AdultGroupCopy.newGroup, back: { cancel() }, subtitle: AdultGroupCopy.stepPeople, bandHeight: 61, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
                }) {
                    picker
                }
            case .name:
                EPPageScreen(title: AdultGroupCopy.nameTitle, header: {
                    EPPageHeader(title: AdultGroupCopy.newGroup, back: { if draft.step == .name, !draft.fixed { draft.back() } else { cancel() } }, subtitle: AdultGroupCopy.stepName, bandHeight: 61, backSize: 41, backLeading: 11, titleSize: 20, titleWeight: .semibold, gap: 12)
                }) {
                    namePage
                }
            }
        }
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
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(AdultGroupCopy.pickerHelper)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("newgroup.helper")
                switch draft.load {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 24)
                        .accessibilityIdentifier("newgroup.loading")
                case .unavailable:
                    Text(AdultGroupCopy.unavailable).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                        .accessibilityIdentifier("newgroup.unavailable")
                case .failed:
                    VStack(spacing: 12) {
                        Text(AdultGroupCopy.loadFailed).foregroundStyle(SagePaint.secondaryText)
                        Button(AdultGroupCopy.retry) { Task { await loadPeople() } }.accessibilityIdentifier("newgroup.loadRetry")
                    }
                    .frame(maxWidth: .infinity).padding(.vertical, 24)
                case .ready:
                    if draft.isEmptyList {
                        Text(AdultGroupCopy.empty).foregroundStyle(SagePaint.secondaryText).frame(maxWidth: .infinity).padding(.vertical, 24)
                            .accessibilityIdentifier("newgroup.empty")
                    } else {
                        HStack {
                            Text(AdultGroupCopy.connectionsHeader)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(SagePaint.secondaryText)
                            Spacer(minLength: 8)
                            Text(AdultGroupCopy.selected(draft.selected.count))
                                .font(.footnote)
                                .foregroundStyle(SagePaint.secondaryText)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("newgroup.connections")
                        PlayerPicker(students: draft.people.map(PickedPlayer.init(person:)), multi: true,
                                     selected: Set(draft.selected.map { "user:" + $0 }),
                                     identifier: "newgroup.picker",
                                     onPick: { pick in if let id = pick.userId { draft.toggle(id) } },
                                     onToggle: { pick in if let id = pick.userId { draft.toggle(id) } })
                    }
                }
                if let text = draft.noticeText {
                    notice(text)
                }
                VStack(spacing: 12) {
                    Button(AdultGroupCopy.continueLabel) { draft.continueToName() }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(!draft.canContinue)
                        .accessibilityIdentifier("newgroup.continue")
                    Button(AdultGroupCopy.cancel) { cancel() }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("newgroup.cancel")
                }
            }
            .padding()
        }
    }

    private var namePage: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(AdultGroupCopy.nameHeader).font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText)
                    Text(AdultGroupCopy.groupNameLabel).font(.subheadline.weight(.semibold))
                    TextField(AdultGroupCopy.groupNameLabel, text: Binding(get: { draft.name }, set: { draft.setName($0) }), prompt: Text(AdultGroupCopy.groupNamePrompt).foregroundStyle(SagePaint.secondaryText))
                        .padding(.horizontal, 12)
                        .frame(minHeight: 43)
                        .background(Color.white)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.line, lineWidth: 1))
                        .focused($nameFocused)
                        .submitLabel(.done)
                        .onSubmit { create() }
                        .disabled(draft.isLocked)
                        .accessibilityLabel(AdultGroupCopy.groupNameLabel)
                        .accessibilityIdentifier("newgroup.name")
                    if draft.nameTooLong {
                        Text(AdultGroupCopy.nameTooLong).font(.caption).foregroundStyle(SagePaint.error)
                    } else if draft.trimmedName.isEmpty {
                        Text(AdultGroupCopy.enterName).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                if let text = draft.noticeText {
                    notice(text)
                }
                VStack(spacing: 12) {
                    if draft.isUncertain {
                        Button(AdultGroupCopy.retry) { retry() }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("newgroup.retry")
                    } else {
                        Button(AdultGroupCopy.createLabel) { create() }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .disabled(!draft.canCreate)
                            .accessibilityIdentifier("newgroup.create")
                    }
                    Button(AdultGroupCopy.cancel) { cancel() }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .accessibilityIdentifier("newgroup.cancel")
                }
            }
            .padding(.horizontal, 17)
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
            result = .success(try await session.api.run(.createChatGroup, payload, stillCurrent: stillCurrent))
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
            result = .success(try await session.api.run(.listChatGroupPeople, NoInput(), stillCurrent: stillCurrent).people)
        } catch {
            result = .failure(error)
        }
        guard draft.accepts(currentScope()) else { return }
        if case .failure(let error) = result, error.isSuperseded { return }
        if case .failure(let error) = result, AdultGroupFailure.classify(error) == .signedOut { session.handle(error) }
        draft.peopleLoaded(result)
    }
}
