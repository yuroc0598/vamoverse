import EventKit
import EventKitUI
import AuthenticationServices
import SwiftUI
import UIKit
import VamoKit

struct Loaded<T: Sendable, Content: View>: View {
    let load: @MainActor () async throws(APIError) -> T
    var otherAccountTitle = "This booking is on another account"
    var reloadsOnDataChange = true
    @ViewBuilder let content: (T, _ reload: @escaping @MainActor () async -> Void) -> Content
    @State private var value: T?
    @State private var error: APIError?
    @State private var hidden = false
    @State private var issued = 0
    @State private var reissued = false
    @Environment(SessionStore.self) private var session
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        Group {
            if let value {
                content(value, reload)
            } else if let error {
                ContentUnavailableView {
                    Label(error.code == "network" ? "Can’t reach Vamoverse" : error.reason == "booking_other_account" ? otherAccountTitle : "Something went wrong", systemImage: "exclamationmark.triangle")
                } description: {
                    Text(error.message)
                } actions: {
                    Button("Try again") { Task { await reload() } }.buttonStyle(EPProminent())
                    if error.reason == "booking_other_account" {
                        Button(role: .destructive) { session.signOut() } label: { Text("Sign out").foregroundStyle(SagePaint.destructive) }
                    }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task { await reload() }
        .onDisappear { hidden = true }
        .onAppear {
            guard hidden else { return }
            hidden = false
            Task { await reload() }
        }
        .onChange(of: scenePhase) { _, phase in if phase == .active, value != nil { Task { await reload() } } }
        .onChange(of: session.dataVersion) { _, _ in if reloadsOnDataChange, value != nil { Task { await reload() } } }
    }

    @MainActor
    private func reload() async {
        issued += 1
        let ticket = issued
        do {
            let fresh = try await load()
            guard ticket == issued else { return }
            value = fresh
            error = nil
            reissued = false
        } catch {
            if error.isSuperseded {
                if value == nil, !reissued, !Task.isCancelled {
                    reissued = true
                    Task { await reload() }
                }
                return
            }
            session.handle(error)
            if value == nil { self.error = error }
        }
    }
}

extension View {
    @MainActor
    func perform<T>(_ session: SessionStore, _ toasts: Toasts, onError: ((APIError) -> Void)? = nil, refresh: Bool = true, resolveError: ((APIError) -> String)? = nil,
                    _ action: @MainActor () async throws(APIError) -> T) async -> T? {
        do {
            let result = try await action()
            if refresh { session.dataChanged() }
            return result
        } catch {
            session.handle(error)
            if let resolveError, !error.isSuperseded { toasts.warn(resolveError(error), seconds: 6) } else { toasts.error(error) }
            onError?(error)
            return nil
        }
    }
}

enum KeyboardDismiss {
    static func hide() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}

extension UIResponder {
    private static weak var vamoFirst: UIResponder?
    static var vamoFirstResponder: UIResponder? {
        vamoFirst = nil
        UIApplication.shared.sendAction(#selector(vamoCapture), to: nil, from: nil, for: nil)
        return vamoFirst
    }
    @objc private func vamoCapture() { UIResponder.vamoFirst = self }
}

private final class DismissTapDelegate: NSObject, UIGestureRecognizerDelegate {
    static let shared = DismissTapDelegate()
    private weak var touchFirstResponder: UIResponder?
    func gestureRecognizer(_: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var view: UIView? = touch.view
        while let current = view {
            if current is UITextField || current is UITextView || current is UIControl { return false }
            view = current.superview
        }
        if let field = UIResponder.vamoFirstResponder as? UIView, let window = touch.window {
            let point = touch.location(in: window)
            if field.convert(field.bounds, to: window).contains(point) { return false }
        }
        guard UIResponder.vamoFirstResponder != nil else { return false }
        touchFirstResponder = UIResponder.vamoFirstResponder
        return true
    }
    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool {
        true
    }
    @objc func fire(_: UITapGestureRecognizer) {
        let before = touchFirstResponder
        touchFirstResponder = nil
        NotificationCenter.default.post(name: .vvChatBlankTap, object: nil)
        DispatchQueue.main.async {
            guard let before, UIResponder.vamoFirstResponder === before else { return }
            KeyboardDismiss.hide()
        }
    }
}

private final class DismissTapHost: UIView {
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard let window, window.gestureRecognizers?.contains(where: { $0.name == "vamo.dismiss" }) != true else { return }
        let tap = UITapGestureRecognizer(target: DismissTapDelegate.shared, action: #selector(DismissTapDelegate.fire))
        tap.name = "vamo.dismiss"
        tap.cancelsTouchesInView = false
        tap.delegate = DismissTapDelegate.shared
        window.addGestureRecognizer(tap)
    }
}

private struct DismissTapHostView: UIViewRepresentable {
    func makeUIView(context: Context) -> DismissTapHost { DismissTapHost() }
    func updateUIView(_ uiView: DismissTapHost, context: Context) {}
}

struct DismissKeyboardOnTapOutside: ViewModifier {
    func body(content: Content) -> some View {
        content.background(DismissTapHostView())
    }
}

extension View {
    func dismissKeyboardOnTapOutside() -> some View {
        modifier(DismissKeyboardOnTapOutside())
    }
}

@MainActor
func endEditingThen(_ run: @escaping @MainActor () -> Void) {
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    Task { @MainActor in run() }
}

struct ReasonSheet: View {
    let title: String
    var message = ""
    var fieldLabel = "Reason (shared with players)"
    var placeholder = "e.g. Rain"
    let confirmLabel: String
    var keepLabel = "Keep it"
    var capitalization: UITextAutocapitalizationType = .sentences
    var canConfirm: (String) -> Bool = { _ in true }
    @Binding var text: String
    let confirm: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(title).font(.headline).accessibilityIdentifier("reason.title")
                    if !message.isEmpty { Text(message).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("reason.message") }
                }
                Section(header: SageHeader(fieldLabel)) {
                    KeypadField(label: fieldLabel, placeholder: placeholder, text: $text, alignment: .natural, keyboard: .default, focusOnAppear: true,
                                capitalization: capitalization, identifier: "reason.field")
                }
            }
            .safeAreaInset(edge: .bottom) {
                Button(role: .destructive) {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    Task { @MainActor in
                        try? await Task.sleep(for: .milliseconds(350))
                        confirm()
                    }
                } label: { Text(confirmLabel).frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .tint(SagePaint.destructive)
                    .controlSize(.large)
                    .disabled(!canConfirm(text))
                    .accessibilityIdentifier("reason.confirm")
                    .padding()
                    .background(.bar)
            }
            .sagePush()
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(keepLabel) { dismiss() } } }
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
    }
}

struct FieldError: Equatable {
    let field: String
    let message: String

    init(field: String, message: String) {
        self.field = field
        self.message = message
    }

    init?(_ error: APIError) {
        guard let field = error.detail("field") else { return nil }
        self.field = field
        self.message = error.plainMessage
    }
}

struct FieldErrorText: View {
    let error: FieldError?
    let field: String

    var body: some View {
        if let error, error.field == field {
            Text(error.message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("fieldError.\(field)")
        }
    }
}

struct MissingMark: View {
    let marks: [String: String]
    let field: String

    var body: some View {
        if let message = marks[field] {
            Text(message).font(.caption).foregroundStyle(SagePaint.error).accessibilityIdentifier("fieldError.\(field)")
        }
    }
}

struct StatusBadge: View {
    let text: String
    var variant: String = "muted"
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Text(text)
            .font(.caption.weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(labelColor)
            .background(background, in: Capsule())
    }

    private var labelColor: Color {
        guard scheme == .light, variant == "success" || variant == "muted" else { return foreground }
        return EP.ink
    }

    private var foreground: Color {
        switch variant {
        case "success": Color.epRole(EP.green, dark: .green)
        case "warning": Color.epRole(EP.red, dark: .orange)
        case "error": Color.epRole(EP.red, dark: .red)
        default: Color.epRole(EP.readable, dark: .secondary)
        }
    }

    private var background: Color { foreground.opacity(0.14) }
}

struct SessionRow<Aside: View>: View {
    let session: SessionView
    var showPrice = true
    var typeLine: String? = nil
    @ViewBuilder var aside: () -> Aside

    var body: some View {
        AdaptiveStack {
            VStack(alignment: .leading, spacing: 3) {
                Text(VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone))
                    .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                Text(session.title).font(.headline).strikethrough(session.isCancelled)
                if let typeLine {
                    Text(typeLine).font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("find.typeLine")
                }
                Text(details).font(.caption).foregroundStyle(SagePaint.secondaryText)
                if let who = session.whoText { Text(who).font(.caption) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if session.isCancelled { StatusBadge(text: "Cancelled", variant: "error") } else { aside() }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }

    private var details: String {
        [typeLine != nil || Labels.shared.offeringKind(session.kind) == session.title ? nil : Labels.shared.offeringKind(session.kind),
         VamoFormat.levelLabel(system: session.levelSystem, min: session.levelMin, max: session.levelMax),
         session.locationName,
         showPrice ? VamoFormat.priceLabel(cents: session.priceCents, methods: session.methods) : nil]
            .compactMap { $0 }.joined(separator: " · ")
    }
}

extension SessionRow where Aside == StatusBadge {
    init(session: SessionView, showPrice: Bool = true, typeLine: String? = nil, guardianBooked: String? = nil) {
        self.init(session: session, showPrice: showPrice, typeLine: typeLine) {
            let invitedOnly = (session.invitedCount ?? 0) > 0 && (session.invitedCount ?? 0) >= session.seatsTaken
            let tag = Labels.shared.rosterStatus("invited")
            let mine = session.mine.flatMap(SessionRow.mineBadge)
            return StatusBadge(text: guardianBooked ?? mine?.text ?? session.statusLabel ?? (invitedOnly ? tag.label : VamoFormat.seatsLabel(taken: session.seatsTaken, capacity: session.capacity, waitlist: session.waitlistCount)),
                               variant: mine?.variant ?? (invitedOnly ? tag.variant : session.isFull ? "muted" : "success"))
        }
    }

    static func mineBadge(_ state: String) -> (text: String, variant: String)? {
        switch state {
        case "offered": (Labels.shared.sessionMineCopy(state, fallback: "A spot opened for you"), "warning")
        case "booked": (Labels.shared.sessionMineCopy(state, fallback: "You’re booked"), "success")
        case "invited": (Labels.shared.sessionMineCopy(state, fallback: "You’re invited"), "warning")
        case "waitlisted": (Labels.shared.sessionMineCopy(state, fallback: "You’re on the waitlist"), "muted")
        case "requested": (Labels.shared.sessionMineCopy(state, fallback: "Waiting for the coach’s OK"), "muted")
        default: nil
        }
    }
}

struct SessionDetails: View {
    let session: SessionView
    var showSeats = true
    var coach = false
    var showPrice = true

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            row("calendar") { Text(VamoFormat.sessionRange(start: session.startsAt, end: session.endsAt, timeZone: session.timezone)).accessibilityIdentifier("session.when") }
            if session.locationName != nil {
                row("mappin.and.ellipse") {
                    VStack(alignment: .leading, spacing: 2) {
                        if MapsLink.visible(session.locationName) != nil || MapsLink.visible(session.locationAddress) != nil {
                            PlaceLink(name: session.locationName, address: session.locationAddress)
                        }
                        if let note = session.locationNote, !note.isEmpty { Text(note).foregroundStyle(SagePaint.secondaryText) }
                        if session.courtStatus == "booked" {
                            Text("Court booked" + (session.courtConfirmation.map { " · #\($0)" } ?? "")).foregroundStyle(SagePaint.positive)
                        }
                        if session.courtStatus == "walk_up" { Text("First-come courts: arrive a few minutes early.").foregroundStyle(SagePaint.secondaryText) }
                    }
                }
            }
            if showPrice {
                row("dollarsign.circle") {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(VamoFormat.priceLabel(cents: session.priceCents, methods: session.methods))
                        if !priceNotes.isEmpty { Text(priceNotes).foregroundStyle(SagePaint.secondaryText) }
                    }
                }
            }
            row("person.2") {
                VStack(alignment: .leading, spacing: 2) {
                    Text(kindLine)
                    if showSeats && (coach || session.capacity > 1) {
                        Text(coach ? session.seatsText ?? VamoFormat.coachSeatsLabel(taken: session.seatsTaken, capacity: session.capacity, waitlist: session.waitlistCount, invited: session.invitedCount ?? 0)
                                   : VamoFormat.seatsLabel(taken: session.seatsTaken, capacity: session.capacity, waitlist: session.waitlistCount)).foregroundStyle(SagePaint.secondaryText)
                        if coach, let queue = session.queueText { Text(queue).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("session.queue") }
                    }
                }
            }
            if let note = session.note, !note.isEmpty {
                Text(note).padding(10).frame(maxWidth: .infinity, alignment: .leading).background(SagePaint.noteFill, in: RoundedRectangle(cornerRadius: 8))
            }
            if let description = session.description, !description.isEmpty { Text(description).foregroundStyle(SagePaint.secondaryText) }
            if session.priceCents > 0 {
                Text(VamoFormat.policyLabel(windowHours: session.cancelWindowHours, lateFeePct: session.lateCancelFeePct, noShowPct: session.noShowFeePct))
                    .font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
        }
        .font(.subheadline)
    }

    private var priceNotes: String {
        guard session.priceCents > 0 else { return "" }
        return [session.cardTiming == "after_session" && session.methods.contains("card") ? Labels.shared.cardTiming("after_session") : nil,
                session.acceptsCredits ? "packages accepted" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    private var kindLine: String {
        var line = Labels.shared.offeringKind(session.kind)
        if let level = VamoFormat.levelLabel(system: session.levelSystem, min: session.levelMin, max: session.levelMax) { line += " · \(level)" }
        if session.audience != "adults" { line += session.audience == "juniors" ? " · Juniors" : " · Adults and juniors" }
        return line
    }

    private func row(_ icon: String, @ViewBuilder content: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: icon).frame(width: 18).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
            content()
        }
    }
}

struct HostedPage: Identifiable, Equatable {
    let id = UUID()
    let url: URL
    var bound: ActiveCheckout? = nil

    @MainActor
    static func booking(url: URL, bookingId: String, capturedViewer: String?, session: SessionStore) -> HostedPage? {
        guard let bound = ActiveCheckout.bind(bookingId: bookingId, capturedViewer: capturedViewer, currentViewer: checkoutScope(session)) else { return nil }
        return HostedPage(url: url, bound: bound)
    }
}

extension View {
    func checkoutSession(_ page: Binding<HostedPage?>, onClose: @escaping (URL?) -> Void) -> some View {
        modifier(CheckoutSession(page: page, onClose: onClose))
    }
}

private struct CheckoutSession: ViewModifier {
    @Binding var page: HostedPage?
    let onClose: (URL?) -> Void
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    func body(content: Content) -> some View {
        content.onChange(of: page?.id, initial: true) { _, id in
            guard let current = page, current.id == id else { return }
            let web = webAuthenticationSession
            let sessionStore = session
            let close = onClose
            let binding = $page
            navigator.checkouts.open(current, authenticate: { url in
                try? await web.authenticate(using: url, callbackURLScheme: "vamoverse", preferredBrowserSession: .ephemeral)
            }, finish: { returned in
                binding.wrappedValue = nil
                sessionStore.dataChanged()
                close(returned)
            })
        }
    }
}

extension View {
    func bookingCheckout(_ page: Binding<HostedPage?>, onOutcome: @escaping (CheckoutOutcome) -> Void) -> some View {
        modifier(BookingCheckoutSession(page: page, onOutcome: onOutcome))
    }
}

private struct BookingCheckoutSession: ViewModifier {
    @Binding var page: HostedPage?
    let onOutcome: (CheckoutOutcome) -> Void
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    func body(content: Content) -> some View {
        content.onChange(of: page?.id, initial: true) { _, id in
            guard let current = page, current.id == id else { return }
            guard let bound = current.bound, !navigator.checkouts.hasFinished(current.id) else { page = nil; return }
            let web = webAuthenticationSession
            let sessionStore = session
            let navigator = navigator
            let close = onOutcome
            let binding = $page
            let began = navigator.checkouts.begin(current, expected: bound, currentViewer: checkoutScope(sessionStore), viewer: { checkoutScope(sessionStore) }, authenticate: { url in
                do {
                    return .url(try await web.authenticate(using: url, callbackURLScheme: "vamoverse", preferredBrowserSession: .ephemeral))
                } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
                    return .cancelled
                } catch {
                    return .failed
                }
            }, finish: { outcome in
                binding.wrappedValue = nil
                if outcome.refreshesBooking {
                    navigator.noteCheckoutReturn(bookingId: bound.bookingId, viewer: bound.viewerKey)
                    sessionStore.dataChanged()
                }
                close(outcome)
            })
            if began == .refused {
                binding.wrappedValue = nil
                close(.refused)
            }
        }
    }
}

struct CalendarSheet: UIViewControllerRepresentable {
    let title: String
    let start: Date
    let end: Date
    let location: String?
    let url: URL
    let onFinish: () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = start
        event.endDate = end
        event.location = location
        event.url = url
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.event = event
        controller.editViewDelegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let onFinish: () -> Void
        init(onFinish: @escaping () -> Void) { self.onFinish = onFinish }
        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) { onFinish() }
    }
}

struct Card<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 12, content: content)
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(SagePaint.card, in: RoundedRectangle(cornerRadius: 16))
    }
}

@MainActor final class SelectAllOnFocus: NSObject {
    private static let shared = SelectAllOnFocus()

    static func install() {
        NotificationCenter.default.addObserver(shared, selector: #selector(began(_:)), name: UITextField.textDidBeginEditingNotification, object: nil)
    }

    @objc private func began(_ note: Notification) {
        guard let field = note.object as? UITextField, field.keyboardType == .decimalPad, let text = field.text, !text.isEmpty else { return }
        DispatchQueue.main.async {
            guard field.isFirstResponder, field.text == text else { return }
            field.selectAll(nil)
        }
    }
}

extension Client {
    var pickerName: String { junior ? [playerName, age.map(String.init)].compactMap { $0 }.joined(separator: " · ") : playerName }
}

struct RowAction: Identifiable {
    struct Confirm {
        let title: String
        let yes: String
        var role: ButtonRole? = nil
        var inline = false
    }

    enum Emphasis { case standard, primary, secondary }

    struct Choice: Identifiable {
        let label: String
        var preferred = false
        let run: @MainActor () async -> Void
        var id: String { label }
    }

    let id: String
    let label: String
    var role: ButtonRole? = nil
    var emphasis = Emphasis.standard
    var disabled = false
    var confirm: Confirm? = nil
    var choices: [Choice]? = nil
    let run: @MainActor () async -> Void
}

extension RowAction {
    static func markPaid(_ title: String, label: String? = nil, methods: [PayMethod]?, preferred: PayMethod? = nil, run: @escaping @MainActor (PayMethod) async -> Void) -> RowAction {
        RowAction(id: "Mark paid", label: label ?? "Mark paid", confirm: .init(title: title, yes: ""),
                  choices: (methods ?? []).map { method in Choice(label: Labels.shared.payMethod(method), preferred: method == preferred) { await run(method) } }) {}
    }
}

@MainActor
func performAction<T>(_ session: SessionStore, _ toasts: Toasts, _ action: @MainActor () async throws(APIError) -> T) async -> T? {
    do {
        let result = try await action()
        session.dataChanged()
        return result
    } catch {
        session.handle(error)
        toasts.error(error)
        return nil
    }
}

@MainActor
func paidFixActions(_ fix: PaidFix, session: SessionStore, toasts: Toasts, reload: @escaping @MainActor () async -> Void) -> [RowAction] {
    let api = session.api
    let booking = fix.target.bookingId, registration = fix.target.registrationId
    func change(_ method: PayMethod) async throws(APIError) -> PaidFixResult {
        if let booking { return try await api.run(.changeBookingPaid, BookingChangePaidInput(bookingId: booking, method: method)) }
        return try await api.run(.changeRegistrationPaid, ChangePaidInput(registrationId: registration, method: method))
    }
    func notPaid() async throws(APIError) -> PaidFixResult {
        if let booking { return try await api.run(.markBookingNotPaid, BookingNotPaidInput(bookingId: booking)) }
        return try await api.run(.markRegistrationNotPaid, NotPaidInput(registrationId: registration))
    }
    func markPaid(_ method: PayMethod) async throws(APIError) {
        if let booking { _ = try await api.run(.markBookingPaid, BookingMarkPaidInput(bookingId: booking, method: method)) }
        else if let registration { _ = try await api.run(.markRegistrationPaid, MarkPaidInput(registrationId: registration, method: method)) }
    }
    func undo(_ run: @escaping @MainActor () async throws(APIError) -> Void) -> @MainActor () async -> Void {
        { if await performAction(session, toasts, { () async throws(APIError) in try await run() }) != nil { await reload() } }
    }
    let undoLabel = Labels.shared.markPaidCopy("undo", fallback: "Undo")
    let others = fix.methods.filter { $0 != fix.current }
    var list: [RowAction] = []
    if !others.isEmpty {
        list.append(RowAction(id: "changePaid", label: fix.changeLabel, confirm: .init(title: fix.changeLabel, yes: ""),
                              choices: others.map { method in
                                  RowAction.Choice(label: Labels.shared.payMethod(method)) {
                                      guard let result = await performAction(session, toasts, { () async throws(APIError) in try await change(method) }) else { return }
                                      if let old = fix.current {
                                          toasts.success(result.message ?? fix.changeLabel, actionLabel: undoLabel, action: undo { () async throws(APIError) in _ = try await change(old) })
                                      } else if let message = result.message { toasts.success(message) }
                                      await reload()
                                  }
                              }) {})
    }
    list.append(RowAction(id: "markNotPaid", label: fix.notPaidLabel, role: .destructive,
                          confirm: .init(title: fix.notPaidConfirm, yes: fix.notPaidLabel, role: .destructive)) {
        guard let result = await performAction(session, toasts, { () async throws(APIError) in try await notPaid() }) else { return }
        if let old = fix.current {
            toasts.success(result.message ?? fix.notPaidLabel, actionLabel: undoLabel, action: undo { () async throws(APIError) in try await markPaid(old) })
        } else if let message = result.message { toasts.success(message) }
        await reload()
    })
    return list
}

struct RowActionBar: View {
    let actions: [RowAction]
    var inlineLimit = 2
    var moneyPills = false
    private var shown: [RowAction] { actions.filter { $0.choices?.isEmpty != true } }
    @State private var pending: RowAction?
    @State private var choosing: RowAction?
    @State private var inline: RowAction?
    @State private var busy = false

    var body: some View {
        if let action = inline, let confirm = action.confirm {
            VStack(alignment: .leading, spacing: 8) {
                Text(confirm.title).font(.subheadline).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("row.confirm")
                HStack(spacing: 8) {
                    Button(confirm.yes, role: confirm.role) { inline = nil; run(action) }
                        .buttonStyle(EPProminent())
                        .accessibilityIdentifier("row.confirm.yes")
                    Button("Back") { inline = nil }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("row.confirm.back")
                }
                .controlSize(.large)
            }
        } else {
            bar
        }
    }

    private var bar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { buttons }
            VStack(alignment: .leading, spacing: 8) { buttons }
        }
        .buttonStyle(.bordered)
        .controlSize(.large)
        .alert(pending?.confirm?.title ?? "", isPresented: Binding { pending != nil } set: { if !$0 { pending = nil } }) {
            Button("Cancel", role: .cancel) {}
            if let action = pending, let confirm = action.confirm {
                Button(confirm.yes, role: confirm.role) { run(action) }
            }
        }
        .alert(choosing?.confirm?.title ?? "", isPresented: Binding { choosing != nil } set: { if !$0 { choosing = nil } }) {
            ForEach(choosing?.choices ?? []) { choice in
                Button(choice.label) {
                    busy = true
                    Task {
                        await choice.run()
                        busy = false
                    }
                }
                .keyboardShortcut(choice.preferred ? .defaultAction : nil)
            }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder
    private var buttons: some View {
        ForEach(Array(shown.prefix(inlineLimit))) { action in
            if action.role != nil {
                barButton(action)
            } else {
                switch action.emphasis {
                case .primary:
                    if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .primary)) }
                    else { barButton(action).buttonStyle(AppActionStyle(role: .primary)) }
                case .secondary:
                    if moneyPills { barButton(action).buttonStyle(MoneyPillStyle(role: .secondary)) }
                    else { barButton(action).buttonStyle(AppActionStyle(role: .secondary)) }
                case .standard: barButton(action)
                }
            }
        }
        if shown.count > inlineLimit {
            Menu {
                ForEach(Array(shown.dropFirst(inlineLimit))) { action in
                    Button(action.label, role: action.role) { start(action) }
                        .disabled(action.disabled || busy)
                        .accessibilityIdentifier(action.id)
                }
            } label: {
                Text("More").lineLimit(1).fixedSize()
            }
            .accessibilityIdentifier("row.more")
        }
    }

    private func barButton(_ action: RowAction) -> some View {
        Button(action.label, role: action.role) { start(action) }
            .lineLimit(1).fixedSize()
            .disabled(action.disabled || busy)
            .accessibilityIdentifier(action.id)
    }

    private func start(_ action: RowAction) {
        if action.choices != nil { choosing = action } else if action.confirm?.inline == true { inline = action } else if action.confirm != nil { pending = action } else { run(action) }
    }

    private func run(_ action: RowAction) {
        busy = true
        Task {
            await action.run()
            busy = false
        }
    }
}

struct MoneyPillStyle: ButtonStyle {
    let role: AppActionStyle.Role
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(role == .primary ? Color.white : Color(hex: 0x335746))
            .padding(.horizontal, 16)
            .frame(minHeight: 36)
            .background(Capsule().fill(role == .primary ? EP.green : Color(hex: 0xE8F1EC)))
            .frame(minHeight: 44)
            .opacity(enabled ? 1 : 0.5)
    }
}

struct AppActionStyle: ButtonStyle {
    enum Role { case primary, secondary }

    static let cornerRadius: CGFloat = 8
    static let minimumSize: CGFloat = 44
    static let navy = EP.green

    let role: Role
    @Environment(\.colorScheme) private var scheme
    @Environment(\.isEnabled) private var enabled
    @Environment(\.epActive) private var epActive

    @ViewBuilder
    func makeBody(configuration: Configuration) -> some View {
        if epActive {
            EPButtonStyle(role: role == .primary ? .primary : .secondary, fillsWidth: false).makeBody(configuration: configuration)
                .frame(minWidth: Self.minimumSize, minHeight: Self.minimumSize)
        } else {
            legacyBody(configuration)
        }
    }

    @ViewBuilder
    private func legacyBody(_ configuration: Configuration) -> some View {
        let light = scheme == .light
        let accent: Color = light ? CalendarPalette.accent : Color.accentColor
        let fill: Color = light ? Self.navy : Color.primary
        let onFill: Color = light ? Color.white : Color(.systemBackground)
        let face: Color = light ? Color.white : Color.clear
        let shape = RoundedRectangle(cornerRadius: Self.cornerRadius, style: .continuous)
        configuration.label
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(role == .primary ? onFill : accent)
            .padding(.horizontal, 14)
            .frame(minWidth: Self.minimumSize, minHeight: Self.minimumSize)
            .background(role == .primary ? fill : face, in: shape)
            .overlay {
                if role == .secondary { shape.strokeBorder(accent, lineWidth: 1) }
            }
            .opacity(configuration.isPressed ? 0.7 : (enabled ? 1 : 0.5))
            .contentShape(shape)
    }
}

struct KeypadField: UIViewRepresentable {
    let label: String
    var placeholder = "$"
    @Binding var text: String
    var alignment: NSTextAlignment = .right
    var keyboard: UIKeyboardType = .decimalPad
    var contentType: UITextContentType? = nil
    var focusOnAppear = false
    var capitalization: UITextAutocapitalizationType = .sentences
    var autocorrect = true
    var identifier: String? = nil
    var secure = false
    var font: UIFont? = nil
    var onSubmit: (@MainActor () -> Void)? = nil
    var onEnd: (@MainActor () -> Void)? = nil
    var format: (@MainActor (String) -> String)? = nil
    var isFocused: Binding<Bool>? = nil

    private var usesDoneBar: Bool { [.decimalPad, .numberPad, .phonePad].contains(keyboard) }

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = placeholder
        field.keyboardType = keyboard
        field.textContentType = contentType
        field.isSecureTextEntry = secure
        field.autocapitalizationType = capitalization
        field.autocorrectionType = autocorrect ? .default : .no
        field.accessibilityIdentifier = identifier
        field.textAlignment = alignment
        field.font = font ?? .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.accessibilityLabel = label
        field.text = text
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        field.addTarget(context.coordinator, action: #selector(Coordinator.ended(_:)), for: .editingDidEnd)
        field.addTarget(context.coordinator, action: #selector(Coordinator.began(_:)), for: .editingDidBegin)
        field.delegate = context.coordinator
        context.coordinator.view = field
        if usesDoneBar {
            let bar = UIToolbar()
            bar.items = [UIBarButtonItem(systemItem: .flexibleSpace), UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak field] _ in field?.resignFirstResponder() })]
            bar.sizeToFit()
            field.inputAccessoryView = bar
        } else {
            field.returnKeyType = onSubmit == nil ? .done : .go
            field.addTarget(context.coordinator, action: #selector(Coordinator.done(_:)), for: .editingDidEndOnExit)
        }
        if focusOnAppear { DispatchQueue.main.async { field.becomeFirstResponder() } }
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.text = $text
        context.coordinator.onSubmit = onSubmit
        context.coordinator.onEnd = onEnd
        context.coordinator.format = format
        context.coordinator.focus = isFocused
        field.accessibilityLabel = label
        let enabled = context.environment.isEnabled
        let coordinator = context.coordinator
        coordinator.wantsEnabled = enabled
        if field.isEnabled != enabled {
            if !enabled && field.isFirstResponder {
                DispatchQueue.main.async { [weak field, weak coordinator] in
                    guard let field, coordinator?.wantsEnabled == false else { return }
                    field.resignFirstResponder()
                    field.isEnabled = false
                }
            } else {
                field.isEnabled = enabled
            }
        }
        if !field.isFirstResponder && field.text != text { field.text = text }
        if field.isSecureTextEntry != secure {
            let current = field.text
            field.text = nil
            field.isSecureTextEntry = secure
            field.text = current
        }
        if context.environment.epActive { field.applyEmeraldPearl(surface: context.environment.epSurface, placeholder: placeholder) } else {
            field.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor { $0.userInterfaceStyle == .dark ? .placeholderText : UIColor(EP.readable) }])
        }
    }

    @MainActor final class Coordinator: NSObject, UITextFieldDelegate {
        var wantsEnabled = true
        var text: Binding<String>
        var onSubmit: (@MainActor () -> Void)?
        var onEnd: (@MainActor () -> Void)?
        var format: (@MainActor (String) -> String)?
        weak var view: UITextField?
        var focus: Binding<Bool>? {
            didSet { focusChanged() }
        }
        init(text: Binding<String>) { self.text = text }
        private func focusChanged() {
            guard focus?.wrappedValue == true, view?.isFirstResponder == false else { return }
            DispatchQueue.main.async { [weak self] in
                guard let view = self?.view, !view.isFirstResponder else { return }
                view.becomeFirstResponder()
            }
        }
        @objc func began(_ field: UITextField) {
            focus?.wrappedValue = true
        }
        @objc func ended(_ field: UITextField) {
            focus?.wrappedValue = false
            onEnd?()
        }
        @objc func changed(_ field: UITextField) {
            if let format, let raw = field.text {
                let formatted = format(raw)
                if formatted != raw { field.text = formatted }
            }
            text.wrappedValue = field.text ?? ""
        }
        func textFieldDidChangeSelection(_ textField: UITextField) {
            let current = textField.text ?? ""
            if text.wrappedValue != current { text.wrappedValue = current }
        }
        @objc func done(_ field: UITextField) {
            field.resignFirstResponder()
            onSubmit?()
        }
    }
}

struct MultilineField: UIViewRepresentable {
    let label: String
    var placeholder = ""
    @Binding var text: String
    var lines: ClosedRange<Int> = 3...8
    var doneBar = true
    var identifier: String? = nil
    var focusRequest = 0
    var capitalization: UITextAutocapitalizationType = .sentences
    var autocorrect = true
    var requestedSelection: NSRange? = nil
    var onTextEdit: ((NSRange?, String?, String) -> Void)? = nil
    var onSelection: ((NSRange?) -> Void)? = nil
    var placeholderColor: UIColor? = nil
    var onSend: (() -> Void)? = nil
    var onFocus: (() -> Void)? = nil
    var onFocusedTap: (() -> Void)? = nil

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.autocapitalizationType = capitalization
        view.autocorrectionType = autocorrect ? .default : .no
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        view.textContainerInset = UIEdgeInsets(top: 4, left: 0, bottom: 4, right: 0)
        view.textContainer.lineFragmentPadding = 0
        view.isScrollEnabled = true
        view.text = text
        view.delegate = context.coordinator
        view.accessibilityLabel = label
        view.accessibilityIdentifier = identifier
        view.setContentHuggingPriority(.defaultLow, for: .horizontal)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let hint = UILabel()
        hint.text = placeholder
        hint.font = view.font
        hint.adjustsFontForContentSizeCategory = true
        hint.textColor = placeholderColor ?? UIColor { $0.userInterfaceStyle == .dark ? .placeholderText : UIColor(EP.readable) }
        hint.numberOfLines = 0
        hint.isAccessibilityElement = false
        hint.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(hint)
        NSLayoutConstraint.activate([
            hint.topAnchor.constraint(equalTo: view.topAnchor, constant: 4),
            hint.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            hint.widthAnchor.constraint(equalTo: view.widthAnchor),
        ])
        hint.isHidden = !text.isEmpty
        context.coordinator.hint = hint
        context.coordinator.tapRelay.fire = { [weak coordinator = context.coordinator] in
            Task { @MainActor in coordinator?.onFocusedTap?() }
        }
        let tap = UITapGestureRecognizer(target: context.coordinator.tapRelay, action: #selector(TapRelay.handleTap))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator.tapRelay
        view.addGestureRecognizer(tap)
        if doneBar {
            let bar = UIToolbar()
            bar.items = [UIBarButtonItem(systemItem: .flexibleSpace), UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak view] _ in view?.resignFirstResponder() })]
            bar.sizeToFit()
            view.inputAccessoryView = bar
        }
        context.coordinator.focusRequest = focusRequest
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.text = $text
        view.accessibilityLabel = label
        let editable = context.environment.isEnabled
        let coordinator = context.coordinator
        coordinator.wantsEnabled = editable
        coordinator.onTextEdit = onTextEdit
        coordinator.onSelection = onSelection
        coordinator.onSend = onSend
        coordinator.onFocus = onFocus
        coordinator.onFocusedTap = onFocusedTap
        if view.isEditable != editable {
            if !editable && view.isFirstResponder {
                DispatchQueue.main.async { [weak view, weak coordinator] in
                    guard let view, coordinator?.wantsEnabled == false else { return }
                    view.resignFirstResponder()
                    view.isEditable = false
                }
            } else {
                view.isEditable = editable
            }
        }
        if (!view.isFirstResponder || onTextEdit != nil || text.isEmpty), view.markedTextRange == nil, view.text != text {
            coordinator.applying = true
            view.text = text
            if let requestedSelection, coordinator.focusRequest != focusRequest { view.selectedRange = requestedSelection }
            coordinator.applying = false
            coordinator.hint?.isHidden = !text.isEmpty
            view.invalidateIntrinsicContentSize()
        }
        if coordinator.focusRequest != focusRequest {
            coordinator.focusRequest = focusRequest
            DispatchQueue.main.async { view.becomeFirstResponder() }
        }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? uiView.bounds.width
        guard width > 0 else { return nil }
        let line = uiView.font?.lineHeight ?? 20
        let inset = uiView.textContainerInset.top + uiView.textContainerInset.bottom
        let fit = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let low = line * CGFloat(lines.lowerBound) + inset, high = line * CGFloat(lines.upperBound) + inset
        return CGSize(width: width, height: min(max(fit, low), high))
    }

    @MainActor final class Coordinator: NSObject, UITextViewDelegate {
        var wantsEnabled = true
        var text: Binding<String>
        var hint: UILabel?
        var focusRequest = 0
        var applying = false
        var onTextEdit: ((NSRange?, String?, String) -> Void)?
        var onSelection: ((NSRange?) -> Void)?
        var onSend: (() -> Void)?
        var onFocus: (() -> Void)?
        var onFocusedTap: (() -> Void)?
        fileprivate let tapRelay = TapRelay()
        private var pendingEdit: (range: NSRange, replacement: String)?
        init(text: Binding<String>) { self.text = text }

        func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText replacement: String) -> Bool {
            if replacement == "\n", !applying, let onSend {
                onSend()
                return false
            }
            if let onTextEdit, !applying {
                if let old = view.text, Range(range, in: old) != nil,
                   (old as NSString).replacingCharacters(in: range, with: replacement).utf16.elementsEqual(old.utf16) {
                    pendingEdit = nil
                    onTextEdit(range, replacement, old)
                } else {
                    pendingEdit = (range, replacement)
                }
            }
            return true
        }

        func textViewDidChange(_ view: UITextView) {
            if let onTextEdit {
                let edit = pendingEdit
                pendingEdit = nil
                onTextEdit(edit?.range, edit?.replacement, view.text)
                textViewDidChangeSelection(view)
            } else {
                text.wrappedValue = view.text
            }
            hint?.isHidden = !view.text.isEmpty
            view.invalidateIntrinsicContentSize()
        }

        func textViewDidChangeSelection(_ view: UITextView) {
            if !applying { onSelection?(view.isFirstResponder && view.markedTextRange == nil ? view.selectedRange : nil) }
        }

        func textViewDidBeginEditing(_ view: UITextView) { textViewDidChangeSelection(view); onFocus?() }

        func textViewDidEndEditing(_ view: UITextView) {
            pendingEdit = nil
            if text.wrappedValue != view.text { text.wrappedValue = view.text }
            onSelection?(nil)
        }
    }
}

private final class TapRelay: NSObject, UIGestureRecognizerDelegate {
    var fire: (() -> Void)?
    @objc func handleTap(_ sender: UITapGestureRecognizer) {
        guard let view = sender.view as? UITextView, view.isFirstResponder else { return }
        fire?()
    }

    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}

struct TapToFocus: ViewModifier {
    var focus: Binding<Bool>?
    func body(content: Content) -> some View {
        if let focus {
            content
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { focus.wrappedValue = true }
        } else {
            content
        }
    }
}

struct FormField: View {
    let label: String
    @Binding var text: String
    var prompt: String = ""
    var multiline = false
    var keyboard: UIKeyboardType = .default
    var hint: String?
    var contentType: UITextContentType?
    var capitalization: UITextAutocapitalizationType
    var autocorrect: Bool
    var identifier: String?
    var format: (@MainActor (String) -> String)?
    var onEnd: (@MainActor () -> Void)?
    var tapFocus: Binding<Bool>? = nil
    var boxed = false
    var labelWeight: Font.Weight = .semibold
    var multilineHeight: CGFloat? = nil
    var lines: ClosedRange<Int> = 3...8

    init(_ label: String, text: Binding<String>, prompt: String = "", multiline: Bool = false, keyboard: UIKeyboardType = .default, hint: String? = nil,
         contentType: UITextContentType? = nil, capitalization: UITextAutocapitalizationType = .sentences, autocorrect: Bool = true, identifier: String? = nil,
         format: (@MainActor (String) -> String)? = nil, onEnd: (@MainActor () -> Void)? = nil, tapFocus: Binding<Bool>? = nil, boxed: Bool = false, labelWeight: Font.Weight = .semibold, multilineHeight: CGFloat? = nil, lines: ClosedRange<Int> = 3...8) {
        self.label = label
        self._text = text
        self.prompt = prompt
        self.multiline = multiline
        self.keyboard = keyboard
        self.hint = hint
        self.contentType = contentType
        self.capitalization = capitalization
        self.autocorrect = autocorrect
        self.identifier = identifier
        self.format = format
        self.onEnd = onEnd
        self.tapFocus = tapFocus
        self.boxed = boxed
        self.labelWeight = labelWeight
        self.multilineHeight = multilineHeight
        self.lines = lines
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if boxed {
                Text(label).font(.system(size: 14, weight: labelWeight)).foregroundStyle(EP.text(.primary, on: .white))
            } else {
                Text(label).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
            }
            Group {
                if multiline {
                    MultilineField(label: label, placeholder: prompt, text: $text, lines: lines, identifier: identifier)
                } else {
                    KeypadField(label: label, placeholder: prompt, text: $text, alignment: .natural, keyboard: keyboard, contentType: contentType,
                                capitalization: capitalization, autocorrect: autocorrect, identifier: identifier, onEnd: onEnd, format: format, isFocused: tapFocus)
                }
            }
            .keyboardType(keyboard)
            .accessibilityLabel(label)
            .modifier(FormBoxedChrome(boxed: boxed, multiline: multiline, multilineHeight: multilineHeight))
            if let hint { Text(hint).font(.caption).foregroundStyle(SagePaint.secondaryText).fixedSize(horizontal: false, vertical: true) }
        }
        .modifier(TapToFocus(focus: tapFocus))
    }
}

private struct FormBoxedChrome: ViewModifier {
    let boxed: Bool
    let multiline: Bool
    var multilineHeight: CGFloat? = nil

    func body(content: Content) -> some View {
        if boxed {
            content
                .frame(maxWidth: .infinity, minHeight: multilineHeight ?? (multiline ? 96 : 44), alignment: .leading)
                .padding(.horizontal, 12)
                .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: 1))
        } else {
            content
        }
    }
}

struct FormBoxedPicker<SelectionValue: Hashable>: View {
    struct Option: Identifiable {
        let value: SelectionValue
        let label: String
        var enabled = true
        var id: SelectionValue { value }
    }
    let label: String
    @Binding var selection: SelectionValue
    var identifier: String? = nil
    var labelWeight: Font.Weight = .semibold
    var options: [Option]

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.system(size: 14, weight: labelWeight)).foregroundStyle(EP.text(.primary, on: .white))
            Menu {
                ForEach(options) { option in
                    Button(option.label) {
                        if option.enabled {
                            selection = option.value
                        }
                    }
                    .disabled(!option.enabled)
                }
            } label: {
                HStack(spacing: 12) {
                    Text(displayLabel).font(.body).foregroundStyle(EP.text(.primary, on: .white))
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(EP.text(.primary, on: .white))
                        .accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .padding(.horizontal, 12)
                .contentShape(Rectangle())
            }
            .background(EP.white, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.fieldRadius, style: .continuous).strokeBorder(Color(ep: EmeraldPearl.fieldBorder), lineWidth: 1))
            .accessibilityLabel(label)
            .accessibilityIdentifier(identifier ?? label)
        }
    }

    private var displayLabel: String {
        options.first(where: { $0.value == selection })?.label ?? ""
    }
}

struct FormBoxedDate: View {
    let label: String
    @Binding var selection: Date
    var components: DatePickerComponents = [.date]
    var lowerBound: Date? = nil
    var identifier: String? = nil
    var labelWeight: Font.Weight = .semibold
    var compact = false
    var inCard = false
    var smallCalendar = false
    var customWheel = false
    var timeZone: TimeZone? = nil
    var open: Binding<Bool>? = nil
    var showsPicker = true

    var body: some View {
        FormDateTimeRow(label: label, selection: $selection, components: components, lowerBound: lowerBound, identifier: identifier, labelWeight: labelWeight, compact: compact, inCard: inCard, smallCalendar: smallCalendar, customWheel: customWheel, timeZone: timeZone, open: open, showsPicker: showsPicker)
    }
}

struct AdaptiveStack<Content: View>: View {
    var spacing: CGFloat = 12
    @ViewBuilder let content: () -> Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: spacing / 2))
            : AnyLayout(HStackLayout(alignment: .top, spacing: spacing))
        layout(content)
    }
}

struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

func writeShareFile(_ export: CSVExport) -> URL? {
    let name = export.filename.replacingOccurrences(of: "/", with: "-")
    let url = FileManager.default.temporaryDirectory.appending(path: name.isEmpty ? "export.csv" : name)
    do { try Data(export.csv.utf8).write(to: url, options: .atomic) } catch { return nil }
    return url
}

struct ActivitySheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

struct PlaceLink: View {
    let name: String?
    let address: String?
    var fixedInk = false

    var body: some View {
        let shownName = MapsLink.visible(name)
        let shownAddress = MapsLink.visible(address)
        let content = VStack(alignment: .leading, spacing: 2) {
            if let shownName {
                let nameText = Text(shownName).underline(MapsLink.url(name: name, address: address) != nil)
                if fixedInk { nameText.foregroundStyle(EP.text(.primary, on: .white)) } else { nameText }
            }
            if let shownAddress { Text(shownAddress).foregroundStyle(fixedInk ? EP.text(.secondary, on: .white) : SagePaint.secondaryText) }
        }
        .fixedSize(horizontal: false, vertical: true)
        if let url = MapsLink.url(name: name, address: address) {
            Link(destination: url) { content.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle()) }
                .accessibilityLabel(MapsLink.accessibilityLabel(name: name, address: address) ?? "")
                .accessibilityHint("Opens Apple Maps")
                .accessibilityIdentifier("place.link")
        } else {
            content
        }
    }
}

extension View {
    func tapTarget(alignment: Alignment = .leading) -> some View {
        frame(minWidth: 44, minHeight: 44, alignment: alignment).contentShape(Rectangle())
    }
}

func attempt<T: Sendable>(_ work: @MainActor () async throws(APIError) -> T) async -> Result<T, APIError> {
    do throws(APIError) { return .success(try await work()) } catch { return .failure(error) }
}
