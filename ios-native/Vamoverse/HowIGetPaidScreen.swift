import SwiftUI
import VamoKit

@MainActor
func sessionScope(_ session: SessionStore) -> String? {
    session.account.map { SessionScope.key(userId: $0.userId, generation: session.signInGeneration) }
}

@MainActor @Observable
final class PaidSummaryStore {
    private(set) var read = ScopedRead<GetPaid>()

    func presentation(_ session: SessionStore) -> HowIGetPaid.Presentation {
        let scope = sessionScope(session)
        return HowIGetPaid.presentation(liveIsProvider: session.account?.isProvider, value: read.visible(for: scope), failure: read.visibleFailure(for: scope))
    }

    func refresh(_ session: SessionStore) async {
        guard HowIGetPaid.entryVisible(liveIsProvider: session.account?.isProvider) else { return }
        let scope = sessionScope(session)
        let ticket = read.begin(for: scope)
        do throws(APIError) {
            let fresh = try await session.api.run(.payHowGet)
            guard !Task.isCancelled else { return }
            read.finish(ticket, with: fresh, startedFor: scope, current: sessionScope(session))
        } catch {
            guard !Task.isCancelled, read.owns(ticket, startedFor: scope, current: sessionScope(session)) else { return }
            read.fail(ticket, with: error, startedFor: scope, current: sessionScope(session))
            if HowIGetPaid.shouldHandle(error) { session.handle(error) }
        }
    }
}

struct HowIGetPaidEntry: View {
    let host: MoneyHost
    var embedded = false
    @Environment(SessionStore.self) private var session
    @State private var store = PaidSummaryStore()

    var body: some View {
        Group {
            if HowIGetPaid.entryVisible(liveIsProvider: session.account?.isProvider) {
                if embedded {
                    entryLink
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("money.howIGetPaid")
                } else {
                    entryLink
                        .padding(.horizontal)
                        .background(.bar)
                        .overlay(alignment: .bottom) { Divider() }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("money.howIGetPaid")
                }
            }
        }
        .onAppear { Task { await store.refresh(session) } }
        .onChange(of: session.dataVersion) { _, _ in Task { await store.refresh(session) } }
        .onChange(of: session.account?.isProvider) { _, _ in Task { await store.refresh(session) } }
    }

    private var entryLink: some View {
        NavigationLink(value: AppLink.howIGetPaid(from: host)) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    if embedded {
                        Text("How I get paid").epText(.primary)
                    } else {
                        Text("How I get paid").foregroundStyle(.primary)
                    }
                    if case .loaded(let paid) = store.presentation(session), let subtitle = HowIGetPaid.subtitle(paid) {
                        if embedded {
                            Text(subtitle).font(.caption).epText(.secondary)
                        } else {
                            Text(subtitle).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                }
                Spacer(minLength: 0)
                if embedded {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).epText(.accent).accessibilityHidden(true)
                } else {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
                }
            }
            .frame(minHeight: 55, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct HowIGetPaidScreen: View {
    let host: MoneyHost
    @State private var store = PaidSummaryStore()
    @Environment(SessionStore.self) private var session

    var body: some View {
        Group {
            switch store.presentation(session) {
            case .hidden:
                ContentUnavailableView("Something went wrong", systemImage: "exclamationmark.triangle")
            case .loading:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed(let error):
                ContentUnavailableView {
                    Label(error.code == "network" ? "Can’t reach Vamoverse" : "Something went wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error.message)
                } actions: {
                    Button("Try again") { Task { await store.refresh(session) } }.buttonStyle(.borderedProminent)
                }
            case .loaded(let paid):
                let rows = HowIGetPaid.rows(paid)
                List {
                    Section { ForEach(rows) { HowIGetPaidRowView(row: $0) } }
                    if HowIGetPaid.showsSharedEdit(rows) {
                        Section {
                            NavigationLink(value: AppLink.howIGetPaidEditor(from: host)) { Text(HowIGetPaid.editMethodsTitle).frame(minHeight: 44, alignment: .leading) }
                                .accessibilityIdentifier("getpaid.edit")
                        }
                    }
                }
                .refreshable { await store.refresh(session) }
            }
        }
        .onAppear { Task { await store.refresh(session) } }
        .onChange(of: session.dataVersion) { _, _ in Task { await store.refresh(session) } }
        .navigationTitle("How I get paid")
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct HowIGetPaidRowView: View {
    let row: HowIGetPaidRow

    var body: some View {
        switch HowIGetPaid.link(for: row.id) {
        case .payouts:
            NavigationLink(value: AppLink.payouts(returned: false)) { content }.accessibilityIdentifier("getpaid.\(row.id)")
        case .none:
            content.accessibilityIdentifier("getpaid.\(row.id)")
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(row.title).fontWeight(.medium)
            Text(row.summary).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            if let qr = row.qr {
                QRCodeView(text: qr, label: "\(row.title) QR code").frame(width: 108, height: 108)
            }
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
