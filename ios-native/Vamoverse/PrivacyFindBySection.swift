import SwiftUI
import VamoKit

// Settings → Privacy → "How people can find you": per-channel find switches
// (Name / Phone number / Verified email) wired to me.privacy.get/set.
// Switch ON = everyone, OFF = none. Fail-closed: the section hides when the
// get fails (6.5 servers have no privacy commands). Junior cap + guardian
// rules are server-enforced (junior_cap refuses 'everyone'); a refused toggle
// reverts with the error toast.

struct PrivacyFindBySection: View {
    let overall: FindVisibility
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var row: PrivacyFindBy? = nil
    @State private var attempted = false
#if VAMO_DIAG
    @State private var diag = "mounted:1 caps:nil get:skipped"
#endif

    private var account: Account? { session.account }

    private func firstNames(_ names: [String]) -> String {
        let firsts = names.map { String($0.split(separator: " ").first ?? Substring($0)) }
        switch firsts.count {
        case 0: return ""
        case 1: return firsts[0]
        case 2: return "\(firsts[0]) and \(firsts[1])"
        default: return firsts.dropLast().joined(separator: ", ") + ", and " + (firsts.last ?? "")
        }
    }

    var body: some View {
        Group {
            if let row {
            VStack(alignment: .leading, spacing: 8) {
                AccountSectionTitle(text: "How people can find you")
                WhiteCard(rows: findRows(row), dividerLeading: 16)
                VStack(alignment: .leading, spacing: 6) {
                    Text("When a switch is off, searching for that detail won’t find you. People you already chat with or book with can still reach you.")
                        .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    if row.hasJunior == true {
                        Text("Kids are never searchable. This always applies to \(firstNames(row.juniorNames ?? [])).")
                            .font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
            } else if !attempted {
                ProgressView()
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .accessibilityIdentifier("me.privacy.loading")
            }
#if VAMO_DIAG
            Text(diag).font(.system(size: 8)).foregroundStyle(SagePaint.secondaryText)
                .accessibilityIdentifier("me.privacy.diag")
#endif
        }
        .task { await load() }
    }

    private func findRows(_ row: PrivacyFindBy) -> [AnyView] {
        var rows = [
            AnyView(findRow(title: "Phone number", sub: account?.phone ?? account?.phoneText,
                    on: row.findByPhone == .everyone, id: "me.privacy.phone", axLabel: "Who can find you by phone number", save: { on in
                        await set(\.findByPhone, to: on)
                    })),
            AnyView(findRow(title: "Name", sub: account?.displayName,
                    on: row.findByName == .everyone, id: "me.privacy.name", axLabel: "Who can find you by name", save: { on in
                        await set(\.findByName, to: on)
                    })),
        ]
        if let handle = account?.username, !handle.isEmpty {
            rows.append(AnyView(findRow(title: "Username", sub: "@\(handle)",
                    on: row.findByUsername == .everyone, id: "me.privacy.username", axLabel: "Who can find you by username", save: { on in
                        await set(\.findByUsername, to: on)
                    })))
        }
        if account?.email != nil {
            rows.append(AnyView(findRow(title: "Email", sub: account?.email,
                    on: row.findByEmail == .everyone, id: "me.privacy.email", axLabel: "Who can find you by email", save: { on in
                        await set(\.findByEmail, to: on)
                    })))
        }
        return rows
    }

    private func findRow(title: String, sub: String?, on: Bool, id: String, axLabel: String? = nil, save: @escaping (Bool) async -> Void) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body)
                if let sub, !sub.isEmpty {
                    Text(sub).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                }
            }
            Spacer(minLength: 8)
            SwitchButton(on: on, action: { Task { await save(!on) } }, label: axLabel ?? title)
        }
        .frame(minHeight: 56, alignment: .leading)
        .accessibilityIdentifier(id)
    }

    private func set(_ key: WritableKeyPath<PrivacyFindBy, FindByLevel>, to on: Bool) async {
        guard let current = row else { return }
        let next: FindByLevel = on ? .everyone : .none
        var optimistic = current
        optimistic[keyPath: key] = next
        row = optimistic
        let input: PrivacyFindBySetInput
        if key == \PrivacyFindBy.findByName { input = PrivacyFindBySetInput(findByName: next) }
        else if key == \PrivacyFindBy.findByPhone { input = PrivacyFindBySetInput(findByPhone: next) }
        else if key == \PrivacyFindBy.findByUsername { input = PrivacyFindBySetInput(findByUsername: next) }
        else { input = PrivacyFindBySetInput(findByEmail: next) }
        let result = await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.updatePrivacy, input)
        })
        row = result ?? current
    }

    private func load() async {
        defer { attempted = true }
#if VAMO_DIAG
        diag = "mounted:1 caps:nil get:skipped role:\(overall)"
#endif
        let caps: AppCapabilities
        do {
            caps = try await session.api.run(.getCapabilities, NoInput())
        } catch {
            if error.isUnauthorized { session.handle(error) }
            return
        }
#if VAMO_DIAG
        diag = "mounted:1 caps:\(caps.privacy) get:skipped role:\(overall)"
#endif
        guard caps.privacy else { return }
        do {
            let loaded: PrivacyFindBy = try await session.api.run(.getPrivacy, NoInput())
            row = loaded
#if VAMO_DIAG
            diag = "mounted:1 caps:true get:ok role:\(overall)"
#endif
        } catch let e {
#if VAMO_DIAG
            diag = "mounted:1 caps:true get:err:\(e.code) role:\(overall)"
#endif
            if e.isUnauthorized { session.handle(e); return }
            row = nil
        }
    }
}
