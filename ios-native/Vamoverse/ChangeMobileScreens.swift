import SwiftUI
import VamoKit

/// Observation bridge for the plain-class engine: the engine bumps `tick` on every state change so SwiftUI re-reads it.
@MainActor @Observable
final class ChangeMobileModel {
    let engine: ChangeMobileEngine
    private(set) var tick = 0

    init(api: APIClient, currentPhone: String?, currentUserId: String, currentText: String, hasPassword: Bool, sameViewer: @escaping @MainActor @Sendable () -> Bool) {
        engine = ChangeMobileEngine(api: api, currentPhone: currentPhone, currentUserId: currentUserId, currentText: currentText, hasPassword: hasPassword, sameViewer: sameViewer)
        engine.didChange = { [weak self] in self?.tick += 1 }
    }
}

private enum ChangeMobileDisplay {
    static func currentLine(phone: String?, text: String) -> String {
        guard let phone, phone.hasPrefix("+1") else { return text }
        let national = formatPhone(phone)
        return national.isEmpty ? text : "+1 \(national)"
    }
}

private struct ChangeMobileLines: View {    let engine: ChangeMobileEngine
    let line: String?
    let context: ChangeMobileCopy.Context
    let action: ChangeMobileFlow.Action
    let identifier: String

    var body: some View {
        if let line, let failure = engine.flow.failure {
            Text(line)
                .font(.footnote)
                .epText(ChangeMobileCopy.isWait(failure, context: engine.flow.unconfirmed ? .verify : context) ? .secondary : (failure == .codeExpired ? .primary : .destructive))
                .epRow()
                .listRowSeparator(.hidden)
                .accessibilityIdentifier(identifier)
        } else if engine.notice == .codeRequested {
            Text(ChangeMobileCopy.codeRequested)
                .font(.footnote)
                .epText(.secondary)
                .epRow()
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("\(identifier).notice")
        }
        if let wait = engine.waitLine(for: action) {
            Text(wait)
                .font(.footnote)
                .epText(.secondary)
                .epRow()
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("\(identifier).wait")
        }
    }
}

private func announce(_ failure: ChangeMobileFailure?, context: ChangeMobileCopy.Context) {
    guard let failure, let text = ChangeMobileCopy.announcement(for: failure, context: context) else { return }
    AccessibilityNotification.Announcement(text).post()
}

struct ChangeMobileEntryScreen: View {
    @Environment(\.dismiss) private var dismiss
    let model: ChangeMobileModel
    let complete: @MainActor () -> Void
    let leaveToProfile: @MainActor () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var numberFocused = false
    @State private var passwordFocused = false
    @State private var announced: ChangeMobileFailure?

    private var engine: ChangeMobileEngine { model.engine }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let _ = (model.tick, context.date)
            screen.onChange(of: context.date) { _, _ in engine.expireIfNeeded() }
        }
        .navigationDestination(isPresented: Binding(get: { engine.flow.sent != nil }, set: { shown in if !shown { engine.edit() } })) {
            ChangeMobileVerifyScreen(model: model, complete: complete).sagePush()
        }
        .onChange(of: model.tick) { _, _ in
            let failure = engine.flow.failure
            guard failure != announced else { return }
            announced = failure
            if engine.flow.sent == nil { announce(failure, context: .start) }
        }
    }

    private var screen: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: ChangeMobileCopy.title, back: { leaveToProfile() })
        }) {
            List {
                HStack(spacing: 8) {
                    Text(ChangeMobileCopy.currentLabel).epText(.primary)
                    Spacer()
                    Text(ChangeMobileDisplay.currentLine(phone: engine.currentPhone, text: engine.currentText)).epText(.secondary).lineLimit(1)
                }
                .frame(minHeight: 44)
                .epRow()
                .listRowSeparator(.hidden)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("mobile.current")
                Text(ChangeMobileCopy.helper)
                    .font(.subheadline)
                    .epText(.secondary)
                    .epRow()
                    .listRowSeparator(.hidden)
                labelled(ChangeMobileCopy.numberLabel) {
                    EPFieldBox(focused: numberFocused) {
                        KeypadField(label: ChangeMobileCopy.numberLabel, placeholder: "", text: Binding(get: { engine.flow.draft }, set: { engine.setDraft($0) }),
                                    alignment: .natural, keyboard: .phonePad, contentType: .telephoneNumber, capitalization: .none, autocorrect: false,
                                    identifier: "mobile.new", format: formatPhone, isFocused: $numberFocused)
                    }
                }
                if engine.hasPassword {
                    labelled(ChangeMobileCopy.passwordLabel) {
                        EPFieldBox(focused: passwordFocused) {
                            KeypadField(label: ChangeMobileCopy.passwordLabel, placeholder: ChangeMobileCopy.passwordLabel, text: Binding(get: { engine.password }, set: { engine.password = $0 }),
                                        alignment: .natural, keyboard: .default, contentType: .password, capitalization: .none, autocorrect: false,
                                        identifier: "mobile.password", secure: true, isFocused: $passwordFocused)
                        }
                    }
                }
                ChangeMobileLines(engine: engine, line: engine.failureLine(context: .start), context: .start, action: .start, identifier: "mobile.error")
                if engine.offersSignIn {
                    Button(ChangeMobileCopy.signInAgain) {
                        guard engine.viewerIsCurrent else { return }
                        session.settleSignedOut(notice: ChangeMobileCopy.reauth, phone: engine.currentPhone)
                    }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .frame(minHeight: 44)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.signInAgain")
                }
                if engine.flow.failure == .phoneChanged {
                    Button(ChangeMobileCopy.checkProfile) {
                        guard engine.viewerIsCurrent else { return }
                        leaveToProfile()
                    }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .frame(minHeight: 44)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.checkProfile")
                } else {
                    Button(engine.startLabel) { Task { await act(await engine.start()) } }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .frame(minHeight: 47)
                        .disabled(!engine.canStart)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.send")
                }
            }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func labelled<Field: View>(_ label: String, @ViewBuilder _ field: () -> Field) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(.subheadline.weight(.semibold)).epText(.primary).accessibilityHidden(true)
            field()
        }
        .padding(.vertical, 12)
        .epRow()
        .listRowSeparator(.hidden)
    }

    private func act(_ event: ChangeMobileEvent?) async {
        switch event {
        case .completed:
            guard engine.viewerIsCurrent else { return }
            toasts.success(ChangeMobileCopy.updated)
            complete()
        case .unauthorized(let error):
            guard engine.viewerIsCurrent else { return }
            session.handle(error)
        case nil:
            break
        }
    }
}

struct ChangeMobileVerifyScreen: View {
    @Environment(\.dismiss) private var dismiss
    let model: ChangeMobileModel
    let complete: @MainActor () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var codeFocused = false
    @State private var announced: ChangeMobileFailure?
    @State private var announcedNotice: ChangeMobileNotice?

    private var engine: ChangeMobileEngine { model.engine }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let _ = (model.tick, context.date)
            screen.onChange(of: context.date) { _, _ in engine.expireIfNeeded() }
        }
        .onChange(of: model.tick) { _, _ in
            let failure = engine.flow.failure
            if failure != announced {
                announced = failure
                if engine.flow.sent != nil { announce(failure, context: .verify) }
            }
            let notice = engine.notice
            if notice != announcedNotice {
                announcedNotice = notice
                if notice == .codeRequested { AccessibilityNotification.Announcement(ChangeMobileCopy.codeRequested).post() }
            }
        }
    }

    @ViewBuilder private var screen: some View {
        Group {
        if let sent = engine.flow.sent {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: ChangeMobileCopy.verifyTitle, back: { dismiss() })
            }) {
                List {
                    Text(ChangeMobileCopy.enter(sent.phoneText ?? formatPhone(sent.phone)))
                        .epText(.primary)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.enter")
                    VStack(alignment: .leading, spacing: 8) {
                        Text(ChangeMobileCopy.codeLabel).font(.subheadline.weight(.semibold)).epText(.primary).accessibilityHidden(true)
                        EPFieldBox(focused: codeFocused) {
                            KeypadField(label: ChangeMobileCopy.codeLabel, placeholder: ChangeMobileCopy.codePlaceholder, text: Binding(get: { engine.code }, set: { engine.code = $0 }),
                                        alignment: .natural, keyboard: .numberPad, contentType: .oneTimeCode, focusOnAppear: true, capitalization: .none, autocorrect: false,
                                        identifier: "mobile.code", format: ChangeMobileFlow.normalizeCode, isFocused: $codeFocused)
                        }
                    }
                    .padding(.vertical, 12)
                    .epRow()
                    .listRowSeparator(.hidden)
                    ChangeMobileLines(engine: engine, line: engine.failureLine(context: .verify), context: .verify, action: .verify, identifier: "mobile.verify.error")
                    if engine.flow.unconfirmed {
                        Button(ChangeMobileCopy.checkProfile) { Task { await act(await engine.checkProfile()) } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .frame(minHeight: 44)
                            .disabled(!engine.canCheck)
                            .epRow()
                            .listRowSeparator(.hidden)
                            .accessibilityIdentifier("mobile.checkProfile")
                    } else {
                        Button(engine.verifyLabel) { Task { await act(await engine.verify()) } }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .frame(minHeight: 44)
                            .disabled(!engine.canVerify)
                            .epRow()
                            .listRowSeparator(.hidden)
                            .accessibilityIdentifier("mobile.verify")
                    }
                    if let wait = engine.resendWaitLine {
                        Text(wait)
                            .font(.footnote)
                            .epText(.secondary)
                            .epRow()
                            .listRowSeparator(.hidden)
                            .accessibilityIdentifier("mobile.resend.wait")
                    }
                    Button(engine.resendLabel) { Task { await act(await engine.resend()) } }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .frame(minHeight: 44)
                        .disabled(!engine.canResend)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.resend")
                    Button(ChangeMobileCopy.edit) { engine.edit() }
                        .buttonStyle(EPButtonStyle(role: .secondary))
                        .frame(minHeight: 44)
                        .disabled(!engine.canEdit)
                        .epRow()
                        .listRowSeparator(.hidden)
                        .accessibilityIdentifier("mobile.edit")
                }
            }
        } else {
            Color.clear
        }
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    private func act(_ event: ChangeMobileEvent?) async {
        switch event {
        case .completed:
            guard engine.viewerIsCurrent else { return }
            toasts.success(ChangeMobileCopy.updated)
            complete()
        case .unauthorized(let error):
            guard engine.viewerIsCurrent else { return }
            session.handle(error)
        case nil:
            break
        }
    }
}
