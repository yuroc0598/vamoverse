import SwiftUI
import VamoKit

struct WaitPlaceSection: View {
    var place: WaitPlace
    var payOptions: [PayOption] = []
    var token: String? = nil
    var timezone: String
    var isSelf: Bool = true
    var coachName: String = ""
    var transport: (any WaitPlaceTransport)? = nil
    var scrollTo: ((String) -> Void)? = nil
    var onPlace: ((WaitPlace?) -> Void)? = nil
    var onTake: ((TakeOfferResult) -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var current: WaitPlace?
    @State private var endedReason: String?
    @State private var askingLeave = false
    @State private var askingGiveUp = false
    @State private var movedNotice: String?
    @State private var pending = false
    @State private var requestId = UUID().uuidString
    @State private var takeView: WaitPlace?
    @State private var taken: TakeOfferResult?

    private var live: any WaitPlaceTransport { transport ?? LiveWaitPlaceTransport(api: session.api) }
    private var shown: WaitPlace? { current ?? (endedReason == nil ? place : nil) }

    var body: some View {
        Group {
            if let over = endedReason {
                Text(WaitPlaceLogic.endLine(endReason: over, coachFirst: InviteOptions.firstName(coachName), subject: isSelf ? "you" : InviteOptions.firstName(place.player.name)))
                    .font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("waitplace.ended")
            } else if let view = shown {
                if view.isOffered {
                    offered(view)
                } else {
                    waiting(view)
                }
            }
        }
        .onChange(of: place) { _, next in
            current = nil
            endedReason = next.isEnded ? next.endReason : nil
        }
        .sheet(item: $takeView, onDismiss: {
            guard let result = taken else { return }
            taken = nil
            onTake?(result)
        }) { view in
            OfferTakeSheet(place: view, kidName: isSelf ? nil : InviteOptions.firstName(view.player.name),
                           timeZone: timezone, token: token, payOptions: payOptions, coachName: coachName,
                           onTake: { result in if result.needsCheckout { taken = result } else { onTake?(result) } },
                           onExpired: { fresh in takeExpired(fresh: fresh) },
                           onVersionChanged: { fresh in takeVersionChanged(fresh: fresh) },
                           onClose: { takeView = nil })
        }
    }

    private func waiting(_ view: WaitPlace) -> some View {
        Card {
            Text(WaitPlaceLogic.waitingLine(view, isSelf: isSelf))
                .font(.subheadline.weight(.medium))
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("waitplace.line")
            Text("If a spot opens, you’ll get a text.")
                .font(.subheadline)
                .foregroundStyle(SagePaint.secondaryText)
                .frame(maxWidth: .infinity, alignment: .leading)
            if askingLeave {
                Text(WaitPlaceLogic.leaveTitle)
                    .font(.headline)
                    .accessibilityIdentifier("waitplace.leaveTitle")
                Text(WaitPlaceLogic.spanLine(view, timeZone: timezone))
                    .font(.subheadline)
                    .foregroundStyle(SagePaint.secondaryText)
                if let moved = movedNotice {
                    Text(moved)
                        .font(.subheadline.weight(.medium))
                        .accessibilityIdentifier("waitplace.moved")
                }
                Text(WaitPlaceLogic.leaveBody(view, isSelf: isSelf))
                    .font(.subheadline)
                    .accessibilityIdentifier("waitplace.leaveBody")
                HStack {
                    Button(role: .destructive) { Task { await leave(view) } } label: { Text(pending ? "Leaving…" : WaitPlaceLogic.leaveAction).frame(maxWidth: .infinity) }
                        .buttonStyle(EPProminent())
                        .disabled(pending)
                        .accessibilityIdentifier("waitplace.leaveGo")
                    Button { askingLeave = false } label: { Text(WaitPlaceLogic.backAction).frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("waitplace.back")
                }
                .id("waitplace.leaveGo")
                .onAppear { scrollTo?("waitplace.leaveGo") }
            } else if view.allows("leave") {
                Button(role: .destructive) { askingLeave = true } label: { Text(WaitPlaceLogic.leaveAction).foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity) }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("waitplace.leave")
            }
        }
    }

    private func offered(_ view: WaitPlace) -> some View {
        Card {
            if let banner = WaitPlaceLogic.offeredBanner(view, timeZone: timezone, isSelf: isSelf) {
                Text(banner)
                    .font(.subheadline.weight(.medium))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("waitplace.banner")
            }
            if askingGiveUp {
                Text(WaitPlaceLogic.giveUpTitle)
                    .font(.headline)
                    .accessibilityIdentifier("waitplace.giveUpTitle")
                Text(WaitPlaceLogic.giveUpBody(isSelf: isSelf, name: view.player.name))
                    .font(.subheadline)
                    .accessibilityIdentifier("waitplace.giveUpBody")
                HStack {
                    Button(role: .destructive) { Task { await giveUp(view) } } label: { Text(pending ? "Giving up…" : WaitPlaceLogic.giveUpAction).frame(maxWidth: .infinity) }
                        .buttonStyle(EPProminent())
                        .disabled(pending)
                        .accessibilityIdentifier("waitplace.giveUpGo")
                    Button { askingGiveUp = false } label: { Text(WaitPlaceLogic.backAction).frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("waitplace.back")
                }
            } else {
            if view.allows("take") {
                    Button { takeView = view } label: { Text(WaitPlaceLogic.takeLabel(priceCents: view.priceCents)).frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .disabled(pending)
                        .accessibilityIdentifier("waitplace.take")
                }
                if view.allows("give_up") {
                    Button(role: .destructive) { askingGiveUp = true } label: { Text("No, leave the waitlist").foregroundStyle(SagePaint.destructive).frame(maxWidth: .infinity) }
                        .buttonStyle(.bordered)
                        .accessibilityIdentifier("waitplace.giveup")
                }
            }
        }
    }

    private func leave(_ view: WaitPlace) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let done = try await live.leave(LeaveWaitlistInput(bookingId: view.bookingId, version: view.version, token: token, requestId: requestId))
            requestId = UUID().uuidString
            session.dataChanged()
            askingLeave = false
            endedReason = done.endReason ?? "left"
            onPlace?(done)
        } catch {
            if (error.reason == "position_changed" || error.reason == "version_changed"), let fresh = error.waitPlaceConflict() {
                requestId = UUID().uuidString
                current = fresh
                movedNotice = WaitPlaceLogic.positionMovedNotice(position: fresh.position)
                onPlace?(fresh)
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func giveUp(_ view: WaitPlace) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let done = try await live.giveUp(DeclineOfferInput(bookingId: view.bookingId, version: view.version, token: token, requestId: requestId))
            requestId = UUID().uuidString
            session.dataChanged()
            askingGiveUp = false
            endedReason = done.endReason ?? "left"
            onPlace?(done)
        } catch {
            if error.reason == "offer_expired" {
                askingGiveUp = false
                endedReason = "expired"
                onPlace?(error.waitPlaceConflict())
            } else if error.reason == "version_changed", let fresh = error.waitPlaceConflict() {
                requestId = UUID().uuidString
                current = fresh
                onPlace?(fresh)
                toasts.warn(error.message)
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func takeExpired(fresh: WaitPlace?) {
        takeView = nil
        requestId = UUID().uuidString
        endedReason = "expired"
        onPlace?(fresh)
    }

    private func takeVersionChanged(fresh: WaitPlace) {
        requestId = UUID().uuidString
        takeView = fresh
        current = fresh
        onPlace?(fresh)
    }
}
