import SwiftUI
import VamoKit

@MainActor
func sessionScope(_ session: SessionStore) -> String? {
    session.account.map { SessionScope.key(userId: $0.userId, generation: session.signInGeneration) }
}

@MainActor @Observable
final class PaidSummaryStore {
    private(set) var read = ScopedRead<GetPaid>()

    func visible(for scope: String?) -> GetPaid? { read.visible(for: scope) }

    func refresh(_ session: SessionStore) async {
        let scope = sessionScope(session)
        let ticket = read.begin(for: scope)
        do throws(APIError) {
            let fresh = try await session.api.run(.payHowGet)
            guard !Task.isCancelled else { return }
            read.finish(ticket, with: fresh, startedFor: scope, current: sessionScope(session))
        } catch {
            guard !Task.isCancelled, read.owns(ticket, startedFor: scope, current: sessionScope(session)) else { return }
            session.handle(error)
        }
    }
}

struct HowIGetPaidEntry: View {
    @Environment(SessionStore.self) private var session
    @State private var store = PaidSummaryStore()

    var body: some View {
        NavigationLink { HowIGetPaidScreen(store: store) } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("How I get paid").foregroundStyle(.primary)
                    if let subtitle = HowIGetPaid.subtitle(store.visible(for: sessionScope(session))) {
                        Text(subtitle).font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary).accessibilityHidden(true)
            }
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal)
        .padding(.top, 4)
        .background(.bar)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("money.howIGetPaid")
        .onAppear { Task { await store.refresh(session) } }
        .onChange(of: session.dataVersion) { _, _ in Task { await store.refresh(session) } }
    }
}

struct HowIGetPaidScreen: View {
    let store: PaidSummaryStore
    @Environment(SessionStore.self) private var session

    var body: some View {
        Group {
            if let paid = store.visible(for: sessionScope(session)) {
                let rows = HowIGetPaid.rows(paid)
                List {
                    Section { ForEach(rows) { HowIGetPaidRowView(row: $0) } }
                    if HowIGetPaid.showsSharedEdit(rows) {
                        Section {
                            NavigationLink { GettingPaidScreen() } label: { Text(HowIGetPaid.editMethodsTitle).frame(minHeight: 44, alignment: .leading) }
                                .accessibilityIdentifier("getpaid.edit")
                        }
                    }
                }
                .refreshable { await store.refresh(session) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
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
            Text(row.summary).font(.subheadline).foregroundStyle(.secondary)
            if let qr = row.qr {
                QRCodeView(text: qr, label: "\(row.title) QR code").frame(width: 108, height: 108)
            }
        }
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
