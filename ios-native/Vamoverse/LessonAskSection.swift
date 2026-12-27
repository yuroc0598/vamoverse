import SwiftUI
import VamoKit

struct LessonAskSection: View {
    var read: LessonAvailability
    var kind: String
    var token: String? = nil
    var timezone: String
    var transport: (any LessonAskTransport)? = nil
    var onOpenTimes: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var playerId: String?
    @State private var card: LessonCard?
    @State private var pending = false
    @State private var requestId = UUID().uuidString

    private var live: any LessonAskTransport { transport ?? LiveLessonAskTransport(api: session.api) }
    private var coachFirst: String { InviteOptions.firstName(read.coachName) }
    private var selected: LessonAvailability.AskPlayer? {
        read.players.first { $0.playerId == (playerId ?? read.players.first?.playerId) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(LessonAskLogic.noTimesLine(coachFirst: coachFirst))
                .font(.subheadline)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("lessonask.none")
            if let card {
                VStack(spacing: 16) {
                    if read.players.count > 1 {
                        whoPicker(current: card.player.playerId)
                    }
                    LessonCardView(card: card, viewerIsCoach: false, idPrefix: "availability.lesson") {
                        await loadCard(requestId: card.requestId)
                    }
                }
            } else if let current = selected {
                if read.players.count > 1 {
                    whoPicker(current: current.playerId)
                }
                if current.alreadyAsked, current.requestId != nil {
                    ProgressView().frame(maxWidth: .infinity)
                        .task(id: current.playerId) { await loadCard(requestId: current.requestId) }
                } else {
                    Text(LessonAskLogic.kindLine(kind: kind, player: current, coachFirst: coachFirst))
                        .font(.subheadline)
                        .accessibilityIdentifier("lessonask.kind")
                    Text(LessonAskLogic.inviteLine(coachFirst: coachFirst))
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                    Button { Task { await ask(player: current) } } label: {
                        Text(pending ? "Sending…" : LessonAskLogic.askButton(kind: kind, forChild: forChildName)).frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(EPButtonStyle(role: .primary))
                    .disabled(pending)
                    .accessibilityIdentifier("lessonask.send")
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 24)
    }

    private func whoPicker(current playerId: String?) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Who’s playing").font(.subheadline.weight(.medium))
            ForEach(read.players, id: \.playerId) { option in
                Button { self.playerId = option.playerId; self.card = nil } label: {
                    HStack {
                        Image(systemName: option.playerId == playerId ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(option.playerId == playerId ? Color.accentColor : SagePaint.secondaryText)
                        Text(option.name).foregroundStyle(.primary)
                        Spacer()
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("lessonask.player.\(option.name)")
            }
        }
    }

    private var forChildName: String? {
        guard read.players.count > 1, let current = selected else { return nil }
        return InviteOptions.firstName(current.name)
    }

    private func ask(player: LessonAvailability.AskPlayer) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do throws(APIError) {
            let made = try await live.ask(CreateLessonRequestInput(coachProviderId: read.coachProviderId, playerId: player.playerId, kind: kind == "hitting" ? "hitting" : nil, version: read.version, requestId: requestId))
            requestId = UUID().uuidString
            session.dataChanged()
            card = made
            toasts.success(LessonAskLogic.sentToast(coachFirst: coachFirst))
        } catch {
            if error.reason == "has_open_times" {
                toasts.warn(LessonAskLogic.openTimesToast(coachFirst: coachFirst), seconds: 6)
                onOpenTimes?()
            } else if error.reason == "already_open" {
                toasts.warn(LessonAskLogic.alreadyAskedToast(coachFirst: coachFirst), seconds: 6)
                if let existing = error.lessonCardConflict() { card = existing }
            } else {
                session.handle(error)
                toasts.error(error)
            }
        }
    }

    private func loadCard(requestId: String?) async {
        guard let requestId else { return }
        do throws(APIError) {
            card = try await live.card(LessonRequestInput(requestId: requestId, token: token))
        } catch {
            session.handle(error)
            toasts.error(error)
        }
    }
}
