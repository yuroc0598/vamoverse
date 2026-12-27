import SwiftUI
import VamoKit

struct ClassWaitlistSection: View {
    var entries: [RosterEntry]
    var sessionTitle: String
    var dayLine: String
    var booked: Int
    var capacity: Int
    var timezone: String
    var transport: (any ClassWaitlistTransport)? = nil
    var onChanged: (() -> Void)? = nil
    @State private var menuEntry: RosterEntry?

    private var waiting: [RosterEntry] {
        entries.filter { ["waiting", "offered", "invited"].contains(ClassWaitlistLogic.rowState($0)) }
    }

    var body: some View {
        if !waiting.isEmpty {
            ForEach(waiting) { entry in
                HStack(spacing: 10) {
                    Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 32)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(entry.playerName).fontWeight(.medium)
                        if let badge = ClassWaitlistLogic.badge(entry) {
                            Text(badge).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                        if let sub = ClassWaitlistLogic.subline(entry, timeZone: timezone) {
                            Text(sub).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                    }
                    Spacer()
                    Button { menuEntry = entry } label: {
                        Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Actions for \(entry.playerName)")
                    .accessibilityIdentifier("classwait.menu.\(entry.bookingId)")
                }
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("classwait.\(entry.bookingId)")
            }
            .sheet(item: $menuEntry) { entry in
                ClassPlayerMenuSheet(entry: entry, sessionTitle: sessionTitle, dayLine: dayLine, booked: booked, capacity: capacity, offeredNames: ClassWaitlistLogic.offeredFirstNames(entries), timezone: timezone, transport: transport) {
                    menuEntry = nil
                    onChanged?()
                }
            }
        }
    }
}

struct ClassPlayerMenuSheet: View {
    var entry: RosterEntry
    var sessionTitle: String
    var dayLine: String
    var booked: Int
    var capacity: Int
    var offeredNames: [String]
    var timezone: String
    var transport: (any ClassWaitlistTransport)? = nil
    var onDone: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var asking: String?
    @State private var askTitle = ""
    @State private var askBody = ""
    @State private var pending = false
    @State private var overLimit: Bool?
    @State private var methods: [PayMethod]?
    @State private var removeVersion: String?
    @State private var preview: RemovePreview?
    @State private var reasonKey: String?
    @State private var note = ""
    @State private var missingReason = false
    @State private var loadingPreview = false

    private var live: any ClassWaitlistTransport { transport ?? LiveClassWaitlistTransport(api: session.api) }
    private var first: String { ClassWaitlistLogic.firstName(entry.playerName) }
    private var payerFirst: String { ClassWaitlistLogic.payerFirstName(entry: entry) }
    private var actions: [ClassMenuAction] { ClassWaitlistLogic.menu(entry) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Avatar(name: entry.playerName, photoUrl: entry.photoUrl, size: 36)
                Text(entry.playerName).font(.headline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("Close", role: .cancel) { dismiss() }
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("classwait.menu.close")
            }
            .padding(.vertical, 8)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity)
            .background(EP.headerMint)
            VStack(alignment: .leading, spacing: 8) {
                if ClassWaitlistLogic.isPaid(entry), !ClassWaitlistLogic.isReported(entry), let paidBy = ClassWaitlistLogic.paidByLine(method: entry.payMethod) {
                    Text(paidBy).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("classwait.menu.paidby")
                }
                if let sub = ClassWaitlistLogic.subline(entry, timeZone: timezone) {
                    Text(sub).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("classwait.menu.info")
                }
                if let claim = entry.sentClaim {
                    Text(ClassWaitlistLogic.claimLine(first: payerFirst, amountCents: claim.amountCents, method: claim.method))
                        .font(.subheadline.weight(.medium))
                        .accessibilityIdentifier("classwait.menu.claim")
                }
                if asking == nil {
                    ForEach(actions, id: \.id) { action in
                        if action.id == "gotIt" {
                            Button { tap(action) } label: {
                                Text(action.label).frame(maxWidth: .infinity)
                            }
                            .buttonStyle(EPButtonStyle(role: .primary))
                            .accessibilityIdentifier("classwait.menu.\(action.id)")
                        } else {
                            Button(role: action.destructive ? .destructive : nil) { tap(action) } label: {
                                Text(action.label).frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("classwait.menu.\(action.id)")
                        }
                    }
                } else if asking == "remove", let info = preview {
                    Text(askTitle).font(.headline).accessibilityIdentifier("classwait.ask.title")
                    Text(ClassWaitlistLogic.removeRefundLine(info.refund)).font(.subheadline).accessibilityIdentifier("classwait.ask.refund")
                    if let offered = info.offeredName, !offered.isEmpty {
                        Text(ClassWaitlistLogic.offeredSpotLine(name: offered)).font(.subheadline).accessibilityIdentifier("classwait.ask.offered")
                    }
                    if info.reasonNeeded {
                        MoveReasonField(reasons: MoveReasonList.ordered, selection: $reasonKey, note: $note, coachFirst: payerFirst, missingReason: missingReason)
                    }
                    HStack {
                        Button { Task { await go() } } label: { Text(pending ? "Working…" : askGoLabel).frame(maxWidth: .infinity) }
                            .buttonStyle(EPProminent())
                            .disabled(pending || loadingPreview)
                            .accessibilityIdentifier("classwait.ask.go")
                        Button("Back", role: .cancel) { asking = nil; preview = nil }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("classwait.ask.back")
                    }
                } else {
                    Text(askTitle).font(.headline).accessibilityIdentifier("classwait.ask.title")
                    Text(askBody).font(.subheadline).accessibilityIdentifier("classwait.ask.body")
                    if (asking == "markPaid" || asking == "changePaid"), let choices = methods {
                        ForEach(choices, id: \.self) { method in
                            Button(ClassWaitlistLogic.methodName(method)) { Task { await payWith(method: method) } }
                                .buttonStyle(.bordered)
                                .frame(maxWidth: .infinity)
                                .disabled(pending)
                                .accessibilityIdentifier("classwait.menu.method.\(method)")
                        }
                        Button("Back", role: .cancel) { asking = nil; methods = nil }
                            .buttonStyle(.bordered)
                            .accessibilityIdentifier("classwait.ask.back")
                    } else {
                        HStack {
                            Button { Task { await go() } } label: { Text(pending ? "Working…" : askGoLabel).frame(maxWidth: .infinity) }
                                .buttonStyle(EPProminent())
                                .disabled(pending)
                                .accessibilityIdentifier("classwait.ask.go")
                            Button("Back", role: .cancel) { asking = nil }
                                .buttonStyle(.bordered)
                                .accessibilityIdentifier("classwait.ask.back")
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .accessibilityIdentifier("classwait.menu.\(entry.bookingId)")
        .toastLayer(toasts)
    }

    private var askGoLabel: String {
        switch asking {
        case "admit": entry.admitLabel ?? "Admit \(first)"
        case "remove": "Remove"
        case "removeWaitlist": "Remove"
        case "gotIt": GotItCopy.yes
        case "cancelInvite": "Cancel invite"
        default: "OK"
        }
    }

    private func tap(_ action: ClassMenuAction) {
        switch action.id {
        case "admit":
            overLimit = nil
            let preview = entry.admitPreview
            let question = ClassWaitlistLogic.admitQuestion(first: first, title: sessionTitle, booked: booked, capacity: capacity, wouldMake: preview?.wouldMake ?? booked + 1, priceCents: preview?.priceCents ?? entry.priceCents, offeredNames: offeredNames.filter { $0 != first })
            askTitle = entry.admitConfirm ?? question.title
            askBody = entry.admitConfirm == nil ? question.body : ""
            asking = "admit"
        case "remind":
            Task { await remind() }
        case "markPaid":
            let choices = entry.markPaidMethods ?? (entry.markPaidMethod.map { [$0] } ?? [])
            if choices.isEmpty {
                Task { await markPaid(method: nil) }
            } else {
                let amount = VamoFormat.money(entry.priceCents)
                askTitle = entry.markPaidConfirm ?? "Mark \(first)’s \(amount) paid? How did they pay?"
                askBody = ""
                methods = choices
                asking = "markPaid"
            }
        case "changePaid":
            let fix = entry.paidFix
            let choices = (fix?.methods ?? []).filter { $0 != fix?.current }
            if !choices.isEmpty {
                askTitle = "How did \(first) pay?"
                askBody = "This only corrects the record. Nothing new is charged."
                methods = choices
                asking = "changePaid"
            }
        case "gotIt":
            askTitle = GotItCopy.question(amount: VamoFormat.money(entry.sentClaim?.amountCents ?? entry.priceCents), payerFirst: payerFirst, item: ClassWaitlistLogic.gotItItem(entry: entry, title: sessionTitle), method: entry.sentClaim?.method, day: dayLine)
            askBody = GotItCopy.message
            asking = "gotIt"
        case "approve":
            Task { await approve() }
        case "decline":
            Task { await decline() }
        case "remove":
            Task { await startRemove() }
        case "removeWaitlist":
            removeVersion = nil
            askTitle = "Remove \(first) from the waitlist for \(sessionTitle) on \(dayLine)?"
            askBody = "\(payerFirst) is told."
            asking = "removeWaitlist"
        case "cancelInvite":
            askTitle = "Cancel the invite to \(first)?"
            askBody = "\(payerFirst) is told the invite is off."
            asking = "cancelInvite"
        default: break
        }
    }

    private func go() async {
        switch asking {
        case "admit": await admit(allowOverLimit: overLimit ?? (booked >= capacity ? true : nil))
        case "remove": await remove()
        case "removeWaitlist": await removeFromWaitlist()
        case "cancelInvite": await cancelInvite()
        case "gotIt": await gotIt()
        default: break
        }
    }

    private func admit(allowOverLimit: Bool?) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let result = try await live.admit(AdmitWaitlistInput(bookingId: entry.bookingId, version: entry.version, allowOverLimit: allowOverLimit, requestId: UUID().uuidString))
            session.dataChanged()
            toasts.success(result.message)
            dismiss()
            onDone()
        } catch {
            if error.reason == "class_full", let info = error.classFullConflict() {
                let question = ClassWaitlistLogic.admitQuestion(first: first, title: sessionTitle, booked: booked, capacity: capacity, wouldMake: info.wouldMake ?? booked + 1, priceCents: info.priceCents ?? entry.priceCents, offeredNames: offeredNames.filter { $0 != first })
                askTitle = question.title
                askBody = question.body
                overLimit = true
            } else {
                session.handle(error)
                if !error.isSuperseded { toasts.warn(PackPay.bookingRefusal(error), seconds: 6) } else { toasts.error(error) }
            }
        }
    }

    private func removeFromWaitlist() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            _ = try await live.removeFromWaitlist(RemoveFromWaitlistInput(bookingId: entry.bookingId, version: removeVersion ?? entry.version, requestId: UUID().uuidString))
            session.dataChanged()
            toasts.success("\(first) removed.")
            dismiss()
            onDone()
        } catch {
            if error.reason == "version_changed", let fresh = error.waitPlaceConflict(), !fresh.isEnded {
                removeVersion = fresh.version
                askBody = "\(error.message)\n\(payerFirst) is told."
            } else {
                session.handle(error)
                if !error.isSuperseded { toasts.warn(PackPay.bookingRefusal(error), seconds: 6) } else { toasts.error(error) }
            }
        }
    }

    private func startRemove() async {
        guard !loadingPreview else { return }
        loadingPreview = true
        defer { loadingPreview = false }
        guard let info = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.removePreview(BookingCardInput(bookingId: entry.bookingId)) }) else { return }
        preview = info
        reasonKey = nil
        note = ""
        missingReason = false
        askTitle = "Remove \(first)?"
        askBody = ""
        asking = "remove"
    }

    private func remove() async {
        guard !pending, let info = preview else { return }
        if info.reasonNeeded, reasonKey == nil {
            missingReason = true
            return
        }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            _ = try await live.remove(CancelBookingInput(bookingId: entry.bookingId, version: info.version, reasonKey: reasonKey, note: note.isEmpty ? nil : note))
            toasts.success("\(first) removed.")
            dismiss()
            onDone()
        } catch {
            if error.reason == "version_changed" {
                preview = nil
                asking = nil
                await startRemove()
            } else {
                session.handle(error)
                if !error.isSuperseded { toasts.warn(PackPay.bookingRefusal(error), seconds: 6) } else { toasts.error(error) }
            }
        }
    }

    private func remind() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        guard await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.remind(RemindInput(bookingId: entry.bookingId)) }) != nil else { return }
        toasts.success("Reminder sent to \(first).")
        dismiss()
        onDone()
    }

    private func markPaid(method: PayMethod?) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        guard await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.markPaid(BookingMarkPaidInput(bookingId: entry.bookingId, method: method)) }) != nil else { return }
        methods = nil
        toasts.success("\(entry.playerName) sees it as paid.")
        dismiss()
        onDone()
    }

    private func payWith(method: PayMethod) async {
        if asking == "changePaid" {
            await changePaid(method: method)
        } else {
            await markPaid(method: method)
        }
    }

    private func gotIt() async {
        guard !pending, let claim = entry.sentClaim else { return }
        guard claim.checkId != nil else {
            await markPaid(method: claim.method)
            return
        }
        guard let checkId = claim.checkId else { return }
        pending = true
        defer { pending = false }
        let result: ClaimAnswered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.gotIt(ClaimAnswerInput(checkId: checkId, got: true)) })
        guard result != nil else { return }
        toasts.success(result?.message ?? "Got it.")
        dismiss()
        onDone()
    }

    private func changePaid(method: PayMethod) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        let result: PaidFixResult? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.changePaid(BookingChangePaidInput(bookingId: entry.bookingId, method: method)) })
        guard result != nil else { return }
        methods = nil
        toasts.success(result?.message ?? "Payment method updated.")
        dismiss()
        onDone()
    }

    private func approve() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        let result: Answered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.approve(BookingInput(bookingId: entry.bookingId)) })
        guard result != nil else { return }
        toasts.success(result?.message ?? "Approved.")
        dismiss()
        onDone()
    }

    private func decline() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        let result: Answered? = await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.decline(BookingInput(bookingId: entry.bookingId)) })
        guard result != nil else { return }
        toasts.success(result?.message ?? "Declined.")
        dismiss()
        onDone()
    }

    private func cancelInvite() async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        guard await perform(session, toasts, resolveError: { PackPay.bookingRefusal($0) }, { () async throws(APIError) in try await live.cancelInvite(CancelBookingInput(bookingId: entry.bookingId)) }) != nil else { return }
        toasts.success("Invite cancelled.")
        dismiss()
        onDone()
    }
}
