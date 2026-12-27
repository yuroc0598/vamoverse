import SwiftUI
import VamoKit

private enum InvitePaint {
    static let priceChip = Color(hex: 0xE8F6EF)
    static let declineInk = Color(hex: 0xA3262B)
    static let cancelInk = Color(hex: 0xA7202D)
    static let dueInk = Color(hex: 0x8A3412)
    static let dueFill = Color(hex: 0xFBE9E2)
    static let dueCalmInk = Color(hex: 0x3C4448)
    static let dueCalmFill = Color(hex: 0xEEF1F0)
    static let mainChat = Color(hex: 0x426D57)
    static let lineBorder = Color(hex: 0xCCDCD3)

    static func bandFill(kind: String) -> Color {
        KindStyle.typeColor(kindKey(kind)) ?? EP.green
    }

    static func kindKey(_ kind: String) -> String {
        if kind == "group" { return "group_lesson" }
        if kind == "match" { return "tournament" }
        return kind
    }
}

private struct InviteRunner {
    let session: SessionStore
    let toasts: Toasts
    let navigator: Navigator

    enum AcceptDone: Sendable, Equatable {
        case checkout(URL)
        case filled(FilledUpInfo)
        case bookingPage(String)
        case level(Player)
        case done
    }

    enum InviteDone: Sendable, Equatable {
        case done
        case race(String)
    }

    @MainActor
    func opensPayPage(card: InviteCard, paying: Binding<Bool>) -> Bool {
        guard let bookingId = card.bookingId else { return false }
        switch InviteCardShown.acceptWay(priceCents: card.priceCents, dates: card.days.count) {
        case .free: return false
        case .paySheet: paying.wrappedValue = true
        case .bookingPage: navigator.open(.booking(id: bookingId, token: nil), isProvider: session.account?.isProvider ?? false)
        }
        return true
    }

    @MainActor
    func sendAccept(card: InviteCard) async -> AcceptDone? {
        guard let bookingId = card.bookingId else { return nil }
        do {
            let accepted = try await session.api.run(.acceptInvite, AcceptInviteInput(bookingId: bookingId, token: nil, allInSeries: false))
            session.dataChanged()
            if let url = accepted.checkoutUrl { return .checkout(url) }
            navigator.recordJustBooked(JustBooked(), bookingId: bookingId)
            toasts.success("Done.")
            return .done
        } catch {
            if error.reason == "rating_or_tier_missing", let found = await InviteLevelAsk.player(session: session, error: error) {
                return .level(found)
            }
            switch InviteCardShown.acceptFail(error) {
            case .filledSheet:
                return .filled(await filledInfo(bookingId: bookingId, position: error.detailNumber("waitlistPosition")))
            case .bookingPage:
                session.handle(error)
                return .bookingPage(bookingId)
            case .notice:
                session.handle(error)
                toasts.warn(PackPay.bookingRefusal(error), seconds: 6)
                return nil
            }
        }
    }

    @MainActor
    func sendDecline(card: InviteCard) async -> InviteDone? {
        guard let bookingId = card.bookingId else { return nil }
        do {
            _ = try await session.api.run(.declineInvite, BookingInput(bookingId: bookingId))
            session.dataChanged()
            toasts.success("You declined.")
            return .done
        } catch {
            if error.status == 409 {
                session.dataChanged()
                return .race(error.message)
            }
            session.handle(error)
            toasts.error(error)
            return nil
        }
    }

    @MainActor
    func sendCancel(card: InviteCard, waiter: String) async -> InviteDone? {
        guard let bookingId = card.bookingId else { return nil }
        do {
            _ = try await session.api.run(.cancelBooking, CancelBookingInput(bookingId: bookingId))
            session.dataChanged()
            toasts.success("Invite cancelled.")
            return .done
        } catch {
            if error.status == 409 {
                session.dataChanged()
                let status: String? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId)).booking.status
                return .race(InviteCardShown.cancelRaceCopy(freshState: cardState(status: status), waiter: waiter, serverMessage: error.message))
            }
            session.handle(error)
            toasts.error(error)
            return nil
        }
    }

    @MainActor
    private func filledInfo(bookingId: String, position: Int?) async -> FilledUpInfo {
        let detail: BookingDetail? = try? await session.api.run(.getBooking, BookingInput(bookingId: bookingId))
        session.dataChanged()
        return FilledUpInfo(position: position, count: 0, refunded: detail?.booking.paymentStatus == "refunded")
    }

    private func cardState(status: String?) -> String? {
        switch status {
        case "invited": return "waiting"
        case "confirmed", "attended": return "accepted"
        case "declined": return "declined"
        case "expired": return "expired"
        case nil: return nil
        default: return "cancelled"
        }
    }

    @MainActor
    func openTarget(card: InviteCard, viewPath: String?, isProvider: Bool) {
        if let viewPath {
            navigator.open(AppLink.parse(viewPath), isProvider: isProvider)
        } else if let bookingId = card.bookingId {
            navigator.open(.booking(id: bookingId, token: nil), isProvider: isProvider)
        }
    }
}

struct InviteCardView: View {
    let card: InviteCard
    let viewerIsCoach: Bool
    let otherName: String?
    let viewPath: String?
    let idPrefix: String
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var current: InviteCard
    @State private var busy = false
    @State private var declining = false
    @State private var declineError: String?
    @State private var cancelling = false
    @State private var cancelError: String?
    @State private var checkoutPage: HostedPage?
    @State private var filledInfo: FilledUpInfo?
    @State private var addingLevel: Player?
    @State private var paying = false

    init(card: InviteCard, viewerIsCoach: Bool, otherName: String?, viewPath: String?, idPrefix: String, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.viewerIsCoach = viewerIsCoach
        self.otherName = otherName
        self.viewPath = viewPath
        self.idPrefix = idPrefix
        self.reload = reload
        _current = State(initialValue: card)
    }

    private var zone: TimeZone { InviteCardShown.zone(card: current, fallback: TimeZone(identifier: defaultTimeZone) ?? .current) }

    private var shown: InviteCardShown.Shown {
        InviteCardShown.shown(card: current, viewerIsCoach: viewerIsCoach, otherName: otherName, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var runner: InviteRunner { InviteRunner(session: session, toasts: toasts, navigator: navigator) }

    private var waiter: String {
        let parent = InviteCardFormat.first(otherName ?? "")
        if !parent.isEmpty { return parent }
        return current.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) } ?? ""
    }

    var body: some View {
        VStack(spacing: 0) {
            band
            VStack(alignment: .leading, spacing: 8) {
                titleRow
                Divider()
                if current.state != "event_cancelled" {
                    dateRow
                    Divider()
                    if current.place != nil {
                        placeRow
                        Divider()
                    }
                    priceRow
                }
                answerArea
                if !shown.buttons.isEmpty {
                    Divider().padding(.top, 2)
                    buttonRow
                }
            }
            .padding(14)
        }
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(InvitePaint.bandFill(kind: current.kind), lineWidth: 1))
        .onChange(of: card) { _, new in current = new }
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                MoveQuestionBox(title: declineTitle, titleId: "\(idPrefix).decline.title") {
                    Text(declineDetail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Text(declineTold).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Decline", style: .red) { Task { await runDecline() } }
                        .accessibilityIdentifier("\(idPrefix).decline.confirm")
                    MoveBoxButton(title: "Back", style: .green) { declining = false }
                        .accessibilityIdentifier("\(idPrefix).decline.back")
                }
            }
        }
        .fullScreenCover(isPresented: declineErrorBinding) {
            MoveOverlay {
                MoveQuestionBox(title: "The invite changed", titleId: "\(idPrefix).decline.error") {
                    Text(declineError ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Back", style: .green) { declineError = nil }
                        .accessibilityIdentifier("\(idPrefix).decline.error.back")
                }
            }
        }
        .fullScreenCover(isPresented: $cancelling) {
            MoveOverlay {
                MoveQuestionBox(title: cancelTitle, titleId: "\(idPrefix).cancel.title") {
                    Text(cancelDetail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Cancel invite", style: .red) { Task { await runCancel() } }
                        .accessibilityIdentifier("\(idPrefix).cancel.confirm")
                    MoveBoxButton(title: "Keep invite", style: .green) { cancelling = false }
                        .accessibilityIdentifier("\(idPrefix).cancel.keep")
                }
            }
        }
        .fullScreenCover(isPresented: cancelErrorBinding) {
            MoveOverlay {
                MoveQuestionBox(title: "The invite changed", titleId: "\(idPrefix).cancel.error") {
                    Text(cancelError ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Back", style: .green) { cancelError = nil }
                        .accessibilityIdentifier("\(idPrefix).cancel.error.back")
                }
            }
        }
        .sheet(item: $filledInfo) { info in
                FilledUpSheet(info: info)
        }
        .checkoutSession($checkoutPage) { _ in }
        .acceptPaySheet(bookingId: current.bookingId, isPresented: $paying, checkoutPage: $checkoutPage, filledInfo: $filledInfo) { Task { await reload?() } }
        .inviteLevelAskSheet(player: $addingLevel) { await reload?() }
    }

    private var band: some View {
        HStack(spacing: 10) {
            Image(systemName: "envelope").font(.system(size: 18, weight: .bold))
            Text(shown.band).font(.system(size: 14, weight: .bold))
            Spacer(minLength: 0)
            Text(shown.kindLabel).font(.system(size: 14, weight: .bold))
        }
        .foregroundStyle(.white)
        .padding(.vertical, 9).padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(InvitePaint.bandFill(kind: current.kind), in: UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
    }

    private var titleRow: some View {
        let style = KindStyle(InvitePaint.kindKey(current.kind))
        return HStack(spacing: 10) {
            Image(systemName: current.kind == "group" ? "person.2.fill" : style.icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(KindStyle.typeInkForFill(InvitePaint.kindKey(current.kind)) ?? EP.ink)
            Text(shown.title).font(.system(size: 16, weight: .bold)).epText(.primary)
        }
    }

    private var dateRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "calendar").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                Text("DATE · TIME").font(.system(size: 11, weight: .semibold)).epText(.secondary)
                Text(shown.dateLine).font(.system(size: 14.5)).epText(.primary)
            }
        }
    }

    private var placeRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "mappin").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                Text("LOCATION").font(.system(size: 11, weight: .semibold)).epText(.secondary)
                Text(current.place ?? "").font(.system(size: 14.5)).epText(.primary)
            }
        }
    }

    private var priceRow: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: "creditcard").font(.system(size: 18)).epText(.primary)
            Text("PRICE").font(.system(size: 11, weight: .semibold)).epText(.secondary)
            Spacer(minLength: 0)
            if current.kind == "camp" || current.kind == "tournament" {
                Text(shown.price).font(.system(size: 16, weight: .bold)).foregroundStyle(KindStyle.typeColor(current.kind) ?? EP.ink)
            } else {
                Text(shown.price).font(.system(size: 16, weight: .bold)).epText(.primary)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(InvitePaint.priceChip, in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    @ViewBuilder private var answerArea: some View {
        if shown.answerTone == nil, let answer = shown.answer {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "calendar.badge.clock").font(.system(size: 20, weight: .semibold)).epText(.primary).padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(answer).font(.system(size: 15, weight: .bold)).epText(.primary)
                    if let second = shown.answerSecond {
                        Text(second).font(.system(size: 13)).epText(.primary)
                    }
                }
            }
            .accessibilityIdentifier("\(idPrefix).answer")
        } else if let answer = shown.answer {
            CardAnswerBox(first: answer, second: shown.answerSecond, tone: shown.answerTone, idPrefix: idPrefix, stacked: true)
        }
    }

    private var buttonRow: some View {
        HStack(spacing: 8) {
            ForEach(shown.buttons, id: \.id) { button in
                cardButton(button)
            }
        }
        .disabled(busy)
    }

    @ViewBuilder private func cardButton(_ button: InviteCardShown.Button) -> some View {
        switch button.style {
        case "danger":
            Button { cancelling = true } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(InvitePaint.cancelInk)
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        case "outline":
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .epText(.primary)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).strokeBorder(InvitePaint.lineBorder, lineWidth: 1))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        default:
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.system(size: 14, weight: .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(.white)
            .background(InvitePaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
            .accessibilityIdentifier("\(idPrefix).\(button.id)")
        }
    }

    private var declineQuestion: InviteCardShown.DeclineQuestion {
        InviteCardShown.declineQuestion(card: current, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var declineTitle: String { declineQuestion.title }
    private var declineDetail: String { declineQuestion.detail }
    private var declineTold: String { declineQuestion.told }

    private var cancelQuestion: InviteCardShown.CancelQuestion {
        InviteCardShown.cancelQuestion(card: current, otherName: otherName, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var cancelTitle: String { cancelQuestion.title }
    private var cancelDetail: String { cancelQuestion.detail }

    private var declineErrorBinding: Binding<Bool> {
        Binding(get: { declineError != nil }, set: { if !$0 { declineError = nil } })
    }

    private var cancelErrorBinding: Binding<Bool> {
        Binding(get: { cancelError != nil }, set: { if !$0 { cancelError = nil } })
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "accept":
            if runner.opensPayPage(card: current, paying: $paying) { return }
            busy = true
            defer { busy = false }
            guard let done = await runner.sendAccept(card: current) else { await reload?(); return }
            switch done {
            case .checkout(let url):
                checkoutPage = HostedPage(url: url)
            case .filled(let info):
                filledInfo = info
            case .bookingPage(let bookingId):
                if current.days.count > 1 {
                    navigator.open(.booking(id: bookingId, token: nil), isProvider: session.account?.isProvider ?? false)
                } else {
                    paying = true
                }
            case .level(let player):
                addingLevel = player
            case .done:
                break
            }
            await reload?()
        case "decline":
            declining = true
        case "view":
            runner.openTarget(card: current, viewPath: viewPath, isProvider: session.account?.isProvider ?? false)
        default:
            break
        }
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: current) else { await reload?(); return }
        if case .race(let message) = done {
            declineError = message
        }
        await reload?()
    }

    @MainActor private func runCancel() async {
        cancelling = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendCancel(card: current, waiter: waiter) else { await reload?(); return }
        if case .race(let message) = done {
            cancelError = message
        }
        await reload?()
    }
}

struct TodoInviteRow: View {
    let item: TodoThread.Item
    let invite: InviteCard
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var busy = false
    @State private var declining = false
    @State private var declineError: String?
    @State private var cancelling = false
    @State private var cancelError: String?
    @State private var checkoutPage: HostedPage?
    @State private var filledInfo: FilledUpInfo?
    @State private var addingLevel: Player?
    @State private var paying = false

    private var shown: InviteCardShown.Shown {
        InviteCardShown.shown(card: invite, viewerIsCoach: CardSide.inviteViewerIsCoach(card: invite, readerPlayerId: session.account?.playerId, readerName: session.account?.displayName, fallbackIsProvider: session.account?.isProvider ?? false), otherName: nil, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var runner: InviteRunner { InviteRunner(session: session, toasts: toasts, navigator: navigator) }

    private var waiter: String {
        let parent = InviteCardFormat.first(item.people?.first?.name ?? "")
        if !parent.isEmpty { return parent }
        return invite.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) } ?? ""
    }

    private var dueUrgent: Bool {
        guard let answerBy = invite.answerBy else { return false }
        return answerBy.timeIntervalSince(Date()) < 24 * 3600
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    TodoDayLeaf(days: item.days, sessionKind: item.sessionKind, fallback: invite.startsAt, yellow: false, timeZone: InviteCardShown.zone(card: invite, fallback: TimeZone(identifier: defaultTimeZone) ?? .current), idSuffix: item.id)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .top, spacing: 8) {
                            VStack(alignment: .leading, spacing: 2) {
                                titleLine
                                whoLine
                                if let answerBy = invite.answerBy {
                                    dueLine(answerBy)
                                }
                            }
                            Spacer(minLength: 8)
                            Text(shown.price).font(.system(size: 15, weight: .semibold)).epText(.primary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todo.row.\(item.id)")
            if !shown.buttons.isEmpty {
                HStack(spacing: 12) {
                    ForEach(shown.buttons, id: \.id) { button in
                        todoButton(button)
                    }
                }
                .padding(.leading, 60)
                .disabled(busy)
            }
        }
        .fullScreenCover(isPresented: $declining) {
            MoveOverlay {
                MoveQuestionBox(title: declineTitle, titleId: "todo.\(item.id).decline.title") {
                    Text(declineDetail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Text(declineTold).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Decline", style: .red) { Task { await runDecline() } }
                        .accessibilityIdentifier("todo.\(item.id).decline.confirm")
                    MoveBoxButton(title: "Back", style: .green) { declining = false }
                        .accessibilityIdentifier("todo.\(item.id).decline.back")
                }
            }
        }
        .fullScreenCover(isPresented: declineErrorBinding) {
            MoveOverlay {
                MoveQuestionBox(title: "The invite changed", titleId: "todo.\(item.id).decline.error") {
                    Text(declineError ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Back", style: .green) { declineError = nil }
                        .accessibilityIdentifier("todo.\(item.id).decline.error.back")
                }
            }
        }
        .fullScreenCover(isPresented: $cancelling) {
            MoveOverlay {
                MoveQuestionBox(title: cancelTitle, titleId: "todo.\(item.id).cancel.title") {
                    Text(cancelDetail).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Cancel invite", style: .red) { Task { await runCancel() } }
                        .accessibilityIdentifier("todo.\(item.id).cancel.confirm")
                    MoveBoxButton(title: "Keep invite", style: .green) { cancelling = false }
                        .accessibilityIdentifier("todo.\(item.id).cancel.keep")
                }
            }
        }
        .fullScreenCover(isPresented: cancelErrorBinding) {
            MoveOverlay {
                MoveQuestionBox(title: "The invite changed", titleId: "todo.\(item.id).cancel.error") {
                    Text(cancelError ?? "").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    MoveBoxButton(title: "Back", style: .green) { cancelError = nil }
                        .accessibilityIdentifier("todo.\(item.id).cancel.error.back")
                }
            }
        }
        .sheet(item: $filledInfo) { info in
                FilledUpSheet(info: info)
        }
        .checkoutSession($checkoutPage) { _ in }
        .acceptPaySheet(bookingId: invite.bookingId, isPresented: $paying, checkoutPage: $checkoutPage, filledInfo: $filledInfo) { Task { await reload?() } }
        .inviteLevelAskSheet(player: $addingLevel) { await reload?() }
    }

    private var titleLine: some View {
        if let main = item.titleMain, !main.isEmpty {
            (Text(main).fontWeight(.bold) + Text(titleForSuffix)).font(.system(size: 16)).epText(.primary)
        } else {
            (Text(invite.title).fontWeight(.bold) + Text(forTitleSuffix)).font(.system(size: 16)).epText(.primary)
        }
    }

    private var titleForSuffix: String {
        if let part = item.titleFor, !part.isEmpty { return " \(part)" }
        return ""
    }

    private var forTitleSuffix: String {
        if let child = invite.forPlayer.flatMap({ $0.name.map(InviteCardFormat.first) }) {
            return " for \(child)"
        }
        return ""
    }

    private func dueLine(_ answerBy: Date) -> some View {
        HStack(spacing: 4) {
            Image(systemName: "clock").font(.system(size: 12)).accessibilityHidden(true)
            Text("Answer by \(InviteCardFormat.dayTime(answerBy, timeZone: InviteCardShown.zone(card: invite, fallback: TimeZone(identifier: defaultTimeZone) ?? .current))).").font(.system(size: 13))
        }
        .foregroundStyle(dueUrgent ? InvitePaint.dueInk : InvitePaint.dueCalmInk)
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(dueUrgent ? InvitePaint.dueFill : InvitePaint.dueCalmFill, in: RoundedRectangle(cornerRadius: 8))
    }

    private var whoLine: some View {
        let zone = InviteCardShown.zone(card: invite, fallback: TimeZone(identifier: defaultTimeZone) ?? .current)
        let start = invite.startsAt.map { InviteCardFormat.hour($0, timeZone: zone) } ?? ""
        let end = invite.endsAt.map { InviteCardFormat.hour($0, timeZone: zone, closing: true) } ?? ""
        let when = start.isEmpty ? "" : "\(start)–\(end)"
        let child = invite.forPlayer.flatMap { $0.name.map(InviteCardFormat.first) }
        let said = item.kind == "event_invite" ? item.context.components(separatedBy: " · ").first.flatMap { $0.isEmpty ? nil : $0 } : nil
        let whom = said ?? child.map { "\(InviteCardFormat.first(invite.invitedBy)) invited \($0)" } ?? "\(InviteCardFormat.first(invite.invitedBy)) invited you"
        let tail = [when, invite.place ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        return Text("\(whom), \(tail)").font(.system(size: 14)).epText(.secondary)
    }

    @ViewBuilder private func todoButton(_ button: InviteCardShown.Button) -> some View {
        if button.id == "decline" || button.id == "cancel" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.id == "cancel" ? "Cancel" : button.label).font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .foregroundStyle(InvitePaint.declineInk)
            .accessibilityIdentifier("todo.\(item.kind).\(button.id)")
        } else if button.id == "view" {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false, minHeight: 36))
            .accessibilityIdentifier("todo.\(item.kind).\(button.id)")
        } else {
            Button { Task { await tap(button.id) } } label: {
                Text(button.label).font(.subheadline.weight(.semibold))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(EPButtonStyle(role: .primary, fillsWidth: false, minHeight: 36))
            .accessibilityIdentifier("todo.\(item.kind).\(button.id)")
        }
    }

    private var declineQuestion: InviteCardShown.DeclineQuestion {
        InviteCardShown.declineQuestion(card: invite, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var declineTitle: String { declineQuestion.title }
    private var declineDetail: String { declineQuestion.detail }
    private var declineTold: String { declineQuestion.told }

    private var cancelQuestion: InviteCardShown.CancelQuestion {
        InviteCardShown.cancelQuestion(card: invite, otherName: item.people?.first?.name, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    private var cancelTitle: String { cancelQuestion.title }
    private var cancelDetail: String { cancelQuestion.detail }

    private var declineErrorBinding: Binding<Bool> {
        Binding(get: { declineError != nil }, set: { if !$0 { declineError = nil } })
    }

    private var cancelErrorBinding: Binding<Bool> {
        Binding(get: { cancelError != nil }, set: { if !$0 { cancelError = nil } })
    }

    @MainActor private func tap(_ id: String) async {
        guard !busy else { return }
        switch id {
        case "accept":
            if runner.opensPayPage(card: invite, paying: $paying) { return }
            busy = true
            defer { busy = false }
            guard let done = await runner.sendAccept(card: invite) else { await reload?(); return }
            switch done {
            case .checkout(let url):
                checkoutPage = HostedPage(url: url)
            case .filled(let info):
                filledInfo = info
            case .bookingPage(let bookingId):
                if invite.days.count > 1 {
                    navigator.open(.booking(id: bookingId, token: nil), isProvider: session.account?.isProvider ?? false)
                } else {
                    paying = true
                }
            case .level(let player):
                addingLevel = player
            case .done:
                break
            }
            await reload?()
        case "decline":
            declining = true
        case "cancel":
            cancelling = true
        case "view":
            runner.openTarget(card: invite, viewPath: item.path, isProvider: session.account?.isProvider ?? false)
        default:
            break
        }
    }

    @MainActor private func runDecline() async {
        declining = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendDecline(card: invite) else { await reload?(); return }
        if case .race(let message) = done {
            declineError = message
        }
        await reload?()
    }

    @MainActor private func runCancel() async {
        cancelling = false
        guard !busy else { return }
        busy = true
        defer { busy = false }
        guard let done = await runner.sendCancel(card: invite, waiter: waiter) else { await reload?(); return }
        if case .race(let message) = done {
            cancelError = message
        }
        await reload?()
    }
}

struct CohostCardView: View {
    let card: CohostCard
    let readerUserId: String?
    let idPrefix: String
    let reload: (@MainActor () async -> Void)?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @State private var current: CohostCard

    init(card: CohostCard, readerUserId: String?, idPrefix: String, reload: (@MainActor () async -> Void)? = nil) {
        self.card = card
        self.readerUserId = readerUserId
        self.idPrefix = idPrefix
        self.reload = reload
        _current = State(initialValue: card)
    }

    private var shown: CohostCardShown.Shown {
        CohostCardShown.shown(card: current, readerUserId: readerUserId, fallbackZone: TimeZone(identifier: defaultTimeZone) ?? .current)
    }

    var body: some View {
        VStack(spacing: 0) {
            band
            VStack(alignment: .leading, spacing: 8) {
                titleRow
                Divider()
                if current.state != "event_cancelled" {
                    dateRow
                    Divider()
                    if current.place != nil {
                        placeRow
                        Divider()
                    }
                    if let cohost = shown.cohost {
                        cohostRow(cohost)
                    }
                }
                answerArea
                if !shown.buttons.isEmpty {
                    Divider().padding(.top, 2)
                    buttonRow
                }
            }
            .padding(14)
        }
        .background(EP.white, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(InvitePaint.bandFill(kind: current.kind), lineWidth: 1))
        .fixedSize(horizontal: false, vertical: true)
        .onChange(of: card) { _, new in current = new }
    }

    private var band: some View {
        HStack(spacing: 10) {
            Image(systemName: "envelope").font(.system(size: 18, weight: .bold))
            Text(shown.band).font(.system(size: 14, weight: .bold))
            Spacer(minLength: 0)
            Text(shown.kindLabel).font(.system(size: 14, weight: .bold))
        }
        .foregroundStyle(.white)
        .padding(.vertical, 9).padding(.horizontal, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(InvitePaint.bandFill(kind: current.kind), in: UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
    }

    private var titleRow: some View {
        let style = KindStyle(InvitePaint.kindKey(current.kind))
        return HStack(spacing: 10) {
            Image(systemName: style.icon).font(.system(size: 18, weight: .semibold)).foregroundStyle(KindStyle.typeInkForFill(InvitePaint.kindKey(current.kind)) ?? EP.ink)
            Text(shown.title).font(.system(size: 16, weight: .bold)).epText(.primary)
        }
    }

    private var dateRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "calendar").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                Text("DATE · TIME").font(.system(size: 11, weight: .semibold)).epText(.secondary)
                Text(shown.dateLine).font(.system(size: 14.5)).epText(.primary)
            }
        }
    }

    private var placeRow: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "mappin").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                Text("LOCATION").font(.system(size: 11, weight: .semibold)).epText(.secondary)
                Text(current.place ?? "").font(.system(size: 14.5)).epText(.primary)
            }
        }
    }

    private func cohostRow(_ line: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "person.fill.checkmark").font(.system(size: 18)).epText(.primary)
            VStack(alignment: .leading, spacing: 2) {
                Text("AS CO-HOST").font(.system(size: 11, weight: .semibold)).epText(.secondary)
                Text(line).font(.system(size: 14.5)).epText(.primary)
            }
        }
    }

    @ViewBuilder private var answerArea: some View {
        if shown.answerTone == nil, let answer = shown.answer {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "calendar.badge.clock").font(.system(size: 20, weight: .semibold)).epText(.primary).padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(answer).font(.system(size: 15, weight: .bold)).epText(.primary)
                    if let second = shown.answerSecond {
                        Text(second).font(.system(size: 13)).epText(.primary)
                    }
                }
            }
            .accessibilityIdentifier("\(idPrefix).answer")
        } else if let answer = shown.answer {
            CardAnswerBox(first: answer, second: shown.answerSecond, tone: shown.answerTone, idPrefix: idPrefix, stacked: true)
        }
    }

    private var buttonRow: some View {
        HStack(spacing: 8) {
            ForEach(shown.buttons, id: \.id) { button in
                Button { tap(button.id) } label: {
                    Text(button.label).font(.system(size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(.white)
                .background(InvitePaint.mainChat, in: RoundedRectangle(cornerRadius: 22))
                .accessibilityIdentifier("\(idPrefix).\(button.id)")
            }
        }
    }

    private func tap(_ id: String) {
        let provider = session.account?.isProvider ?? false
        switch id {
        case "view":
            if let path = current.path { navigator.open(AppLink.parse(path), isProvider: provider) }
        case "viewRequest", "manage":
            navigator.open(.manageEvent(id: current.eventId), isProvider: provider)
        default:
            break
        }
    }
}
