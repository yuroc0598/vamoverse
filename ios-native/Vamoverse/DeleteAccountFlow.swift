import SwiftUI
import VamoKit

struct DeleteBlockersSections: View {
    let blockers: DeleteBlockers
    let onContinue: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    private func bottomLine(bookings: Int, payments: Int) -> String {
        var parts: [String] = []
        if bookings > 0 { parts.append("Cancel \(bookings == 1 ? "this booking" : "these bookings")") }
        if payments > 0 { parts.append("\(bookings > 0 ? "settle" : "Settle") \(payments == 1 ? "this payment" : "these payments")") }
        return parts.joined(separator: " and ") + " first. Then you can delete the account."
    }

    private func open(_ row: DeleteBlockerRow) {
        navigator.open(AppLink.parse(row.path), isProvider: session.account?.isProvider ?? false)
    }

    private func rows(_ rows: [DeleteBlockerRow], moreIn: String) -> some View {
        var cards = rows.prefix(4).map { row in
            AnyView(Button { open(row) } label: {
                EPRowLabel(title: row.title, subtitle: deleteRowHidesDetail(row.detail) ? nil : row.detail, minHeight: 56) { SvgChevron() }
            }
            .buttonStyle(.plain))
        }
        if rows.count > 4 {
            cards.append(AnyView(Text("…and \(rows.count - 4) more in \(moreIn).")
                .font(.subheadline)
                .foregroundStyle(EP.text(.secondary, on: .white))
                .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)))
        }
        return WhiteCard(rows: cards, dividerLeading: 16)
    }

    var body: some View {
        if !blockers.children.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                AccountSectionTitle(text: "Children on this account (\(blockers.children.count))")
                    .accessibilityIdentifier("account.delete.children")
                WhiteCard(rows: blockers.children.map { child in
                    AnyView(Text(child)
                        .font(.body)
                        .foregroundStyle(EP.text(.primary, on: .white))
                        .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading))
                }, dividerLeading: 16)
            }
        }
        if !blockers.toCancel.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                AccountSectionTitle(text: "Upcoming bookings to cancel first (\(blockers.toCancel.count))")
                    .accessibilityIdentifier("account.delete.bookings")
                rows(blockers.toCancel, moreIn: "Calendar")
            }
        }
        if !blockers.toSettle.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                AccountSectionTitle(text: "Payments to settle first (\(blockers.toSettle.count))")
                    .accessibilityIdentifier("account.delete.payments")
                rows(blockers.toSettle, moreIn: "Money")
            }
        }
        if !blockers.toCancel.isEmpty || !blockers.toSettle.isEmpty {
            Text(bottomLine(bookings: blockers.toCancel.count, payments: blockers.toSettle.count))
                .font(.subheadline)
                .foregroundStyle(EP.text(.primary, on: .white))
        } else {
            Text("No upcoming bookings and nothing to pay. You can continue.")
                .font(.subheadline)
                .foregroundStyle(EP.text(.primary, on: .white))
        }
        Button("Continue to verification") { onContinue() }
            .buttonStyle(EPButtonStyle(role: .primary))
            .disabled(!blockers.canDelete)
            .accessibilityIdentifier("account.delete.continue")
    }
}

struct DeleteVerifyPage: View {
    let maskedPhone: String?
    let onVerified: (String) -> Void
    let onCancel: () -> Void
    @Environment(SessionStore.self) private var session
    @State private var codeShown = false
    @State private var sent: PasswordCodeSent?
    @State private var code = ""
    @State private var line: String?
    @State private var busy = false
    @State private var justSent = false

    var body: some View {
        VStack(spacing: 0) {
            AccountPageHeader(title: codeShown ? PasswordStepUp.codeTitle : PasswordStepUp.verifyTitle, back: { codeShown ? backToVerify() : onCancel() }, backId: "account.delete.verify.back")
            ScrollView {
                if codeShown {
                    codeBody
                } else {
                    verifyBody
                }
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .background(EP.syslineCard.ignoresSafeArea())
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .toolbar(.hidden, for: .navigationBar)
    }

    private var verifyBody: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("To delete your account, first verify with a code. We’ll send it to \(maskedPhone ?? "the number on your account").")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
            if let line {
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.error)
                    .accessibilityIdentifier("account.delete.error")
            }
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                let seconds = PasswordStepUp.waitSeconds(until: sent?.resendAt, now: session.api.serverNow())
                Button { Task { await send() } } label: {
                    Text(seconds > 0 ? SignInCopy.resendIn(seconds) : PasswordStepUp.textMeACode).padding(.vertical, 3)
                }
                .buttonStyle(EPButtonStyle(role: .primary))
                .disabled(busy || seconds > 0)
                .accessibilityIdentifier("account.delete.sendCode")
            }
            Button("Cancel") { onCancel() }
                .buttonStyle(EPButtonStyle(role: .outlined))
                .accessibilityIdentifier("account.delete.cancel")
        }
        .padding()
    }

    private var codeBody: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                if let phone = PasswordStepUp.maskedPhone(sent?.phoneText) {
                    Text("Enter the code for \(phone).").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                } else {
                    Text("Enter the code we texted you").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                }
                DeleteCodeBoxes(text: Binding(get: { code }, set: { code = String($0.filter(\.isNumber).prefix(PasswordStepUp.codeLength)) }))
                if let line {
                    Text(line)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.error)
                        .accessibilityIdentifier("account.delete.code.error")
                }
            }
            Button { Task { await verify() } } label: {
                Text("Continue").padding(.vertical, 3)
            }
            .buttonStyle(EPButtonStyle(role: .primary))
            .disabled(busy || code.count != PasswordStepUp.codeLength)
            .accessibilityIdentifier("account.delete.codeContinue")
            TimelineView(.periodic(from: .now, by: 1)) { _ in
                let seconds = PasswordStepUp.waitSeconds(until: sent?.resendAt, now: session.api.serverNow())
                Button(seconds > 0 ? SignInCopy.resendIn(seconds) : SignInCopy.resendCode) {
                    Task { await send() }
                }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(seconds > 0 ? SagePaint.secondaryText : EP.green)
                .disabled(busy || seconds > 0)
                .accessibilityIdentifier("account.delete.resend")
            }
            if justSent {
                Text("Code sent.")
                    .font(.footnote)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("account.delete.code.sent")
            }
        }
        .padding()
    }

    private func backToVerify() {
        code = ""
        line = nil
        codeShown = false
    }

    private func failureLine(_ error: APIError) -> String? {
        PasswordStepUp.line(for: PasswordStepUp.failure(of: error), message: error.plainMessage, now: session.api.serverNow())
    }

    private func send() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let issued: PasswordCodeSent = try await session.api.run(.sendDeleteCode, NoInput())
            sent = issued
            code = ""
            line = nil
            codeShown = true
            justSent = true
        } catch {
            if error.isUnauthorized { session.handle(error); return }
            line = failureLine(error)
        }
    }

    private func verify() async {
        guard !busy, code.count == PasswordStepUp.codeLength else { return }
        busy = true
        defer { busy = false }
        do {
            let proof: PasswordProof = try await session.api.run(.verifyDeleteCode, PasswordCodeVerifyInput(code: code))
            onVerified(proof.proof)
        } catch {
            code = ""
            if error.isUnauthorized { session.handle(error); return }
            line = failureLine(error)
        }
    }
}

private struct DeleteCodeBoxes: View {
    @Binding var text: String
    @State private var focused = false

    var body: some View {
        let height: CGFloat = 52
        ZStack {
            HStack(spacing: 9) {
                ForEach(0..<PasswordStepUp.codeLength, id: \.self) { index in
                    let digit = index < text.count ? String(Array(text)[index]) : ""
                    let active = focused && index == min(text.count, PasswordStepUp.codeLength - 1)
                    let shape = RoundedRectangle(cornerRadius: 10, style: .continuous)
                    Text(digit).font(.title3.weight(.semibold)).monospacedDigit().frame(width: 52, height: 52)
                        .background(shape.fill(EP.white))
                        .overlay(shape.strokeBorder(active ? EP.green : EP.mint, lineWidth: active ? 2 : 1))
                }
            }
            .accessibilityHidden(true)
            KeypadField(label: "Verification code", placeholder: "", text: $text, alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode,
                        focusOnAppear: true, identifier: "account.delete.code", isFocused: $focused)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .opacity(0.011)
        }
        .frame(height: height)
        .contentShape(Rectangle())
    }
}
