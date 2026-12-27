import SwiftUI
import VamoKit

struct DeclineInviteRequest: Identifiable, Equatable {
    let registrationId: String
    let token: String?
    let hostFirst: String
    let timeRange: String?
    let priceText: String?
    let timeZone: String
    var id: String { registrationId }
}

struct DeclineInviteSheet: View {
    let request: DeclineInviteRequest
    let done: () -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var preview: DeclineInvitePreview?
    @State private var changedBox: String?
    @State private var failed = false
    @State private var declining = false

    private var title: String {
        guard let preview else { return "Decline this invite?" }
        return DeclineInviteCopy.title(playerName: preview.playerName, days: preview.days.count)
    }

    private var message: String? {
        guard let preview else { return failed ? "Couldn't load the invite." : nil }
        let labels: [String]
        if preview.days.count == 1, let day = preview.days.first {
            labels = [VamoFormat.date(day.startsAt, timeZone: request.timeZone)]
        } else {
            labels = preview.days.map(\.dayLabel)
        }
        return DeclineInviteCopy.middle(eventTitle: preview.eventTitle, labels: labels, time: request.timeRange)
            + "\n" + DeclineInviteCopy.bottom(hostFirst: request.hostFirst, days: preview.days.count, spotsLine: preview.spotsLine)
    }

    private var box: AnyView? {
        guard let changedBox else { return nil }
        return AnyView(
            VStack(alignment: .leading, spacing: 4) {
                Text("What changed").font(.system(size: 14, weight: .semibold)).foregroundStyle(EP.ink)
                Text(changedBox).font(.system(size: 14)).foregroundStyle(SagePaint.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(EP.hairline, lineWidth: 1))
            .accessibilityIdentifier("invite.decline.changed")
        )
    }

    var body: some View {
        Group {
            if preview == nil && !failed {
                EPConfirmCard(title: "Decline this invite?", message: nil, actionLabel: "Decline", cardId: "invite.decline.card", goId: "invite.decline.go", backId: "invite.decline.back", onAction: {}, onBack: done, field: AnyView(ProgressView().padding(.top, 12)), actionEnabled: false)
            } else {
                EPConfirmCard(title: title, message: message, actionLabel: "Decline", cardId: "invite.decline.card", goId: "invite.decline.go", backId: "invite.decline.back", onAction: { Task { await decline() } }, onBack: done, actionTone: .destructive, field: box, actionEnabled: preview != nil && !(preview?.days.isEmpty ?? true) && !declining)
            }
        }
        .task { await load() }
    }

    private func load() async {
        failed = false
        do throws(APIError) {
            preview = try await session.api.run(.previewDeclineRegistrationInvite, RegistrationInput(registrationId: request.registrationId, token: request.token))
        } catch {
            if error.reason == "not_invited" {
                toasts.warn(error.message)
                done()
                return
            }
            failed = true
        }
    }

    private func decline() async {
        guard let current = preview, !current.days.isEmpty, !declining else { return }
        declining = true
        defer { declining = false }
        do throws(APIError) {
            let _: DeclinedInvite = try await session.api.run(.declineRegistrationInvite, RegistrationInput(registrationId: request.registrationId, token: request.token, version: current.version))
            session.dataChanged()
            toasts.success("You declined.")
            done()
        } catch {
            if error.reason == "not_invited" {
                toasts.warn(error.message)
                done()
                return
            }
            if let fresh = freshPreview(error) {
                if fresh.days.isEmpty || error.reason == "invite_closed" {
                    changedBox = fresh.days.isEmpty ? "The camp was cancelled. Nothing was declined." : "This invite is no longer open. Nothing was declined."
                } else {
                    let removed = current.days.filter { old in !fresh.days.contains { $0.dayId == old.dayId } }.map(\.dayLabel)
                    changedBox = DeclineInviteCopy.changed(removed: removed, now: fresh.days.map(\.dayLabel), price: request.priceText)
                }
                preview = fresh
                return
            }
            if error.reason == "invite_closed" {
                toasts.warn("This invite is no longer open.")
                done()
                return
            }
            toasts.warn(error.message, seconds: 6)
        }
    }

    private func freshPreview(_ error: APIError) -> DeclineInvitePreview? {
        guard case .object(let raw)? = error.details?["declinePreview"],
              let data = try? JSONEncoder().encode(raw) else { return nil }
        return try? VamoJSON.decoder().decode(DeclineInvitePreview.self, from: data)
    }
}
