import SwiftUI
import VamoKit

struct CoachMoveSheet: View {
    let session: SessionView
    let kids: Bool
    let toldNames: [String]
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var store
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @State private var scope = "one"
    @State private var day: Date
    @State private var time: Date
    @State private var place: String
    @State private var saving = false
    @State private var clashMessage: String?
    @State private var movePrompt: String?
    @State private var retried = false
    @State private var clashSeries = false

    init(session: SessionView, kids: Bool = false, toldNames: [String] = [], reload: @escaping @MainActor () async -> Void) {
        self.session = session
        self.kids = kids
        self.toldNames = toldNames
        self.reload = reload
        _day = State(initialValue: session.startsAt.addingTimeInterval(86400))
        _time = State(initialValue: session.startsAt)
        _place = State(initialValue: session.locationName ?? "")
    }

    private var series: Bool { session.oneTime != true }
    private var dateShort: String { VamoFormat.date(session.startsAt, timeZone: session.timezone) }

    private var toldTitle: String {
        let count = toldNames.count
        if kids { return "\(count) \(count == 1 ? "family" : "families") will be told" }
        return "\(count) \(count == 1 ? "person" : "people") will be told"
    }

    var body: some View {
        NavigationStack {
            Form {
                if series {
                    Section {
                        EPSegmented(selection: $scope, options: [(value: "one", label: "Just \(dateShort)"), (value: "all", label: "All from then on")], identifier: "move.scope")
                    }
                }
                Section {
                    FormDateTimeRow(label: "New day", selection: $day, identifier: "move.day")
                    FormDateTimeRow(label: "New time", selection: $time, components: [.hourAndMinute], identifier: "move.time")
                    FormField("Where", text: $place, identifier: "move.where")
                }
                if !toldNames.isEmpty {
                    Section {
                        Text(toldTitle).font(.headline).accessibilityIdentifier("move.toldTitle")
                        Text(toldNames.joined(separator: ", ")).font(.subheadline).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("move.toldNames")
                        Text("Silence counts as OK; anyone who doesn’t answer gets one reminder. Anyone who can’t make it can cancel for free until it starts.").font(.caption).foregroundStyle(SagePaint.secondaryText).accessibilityIdentifier("move.toldNote")
                    }
                }
            }
            .environment(\.timeZone, TimeZone(identifier: session.timezone) ?? .current)
            .environment(\.calendar, Zoned.calendar(session.timezone))
            .safeAreaInset(edge: .bottom) {
                Button { save() } label: { Text(saving ? "Moving…" : "Move").frame(maxWidth: .infinity) }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(saving)
                    .accessibilityIdentifier("move.confirm")
                    .padding()
                    .background(.bar)
            }
            .sagePush()
            .navigationTitle("Move")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Back") { dismiss() } } }
            .navigationBarTitleDisplayMode(.inline)
            .alert(SessionMoveClash.title, isPresented: Binding { clashMessage != nil } set: { if !$0 { clashMessage = nil } }) {
                Button(SessionMoveClash.moveAnyway) {
                    retried = true
                    clashMessage = nil
                    Task {
                        if clashSeries {
                            clashSeries = false
                            await commitSeries(overlap: true)
                        } else {
                            await commit(overlap: true)
                        }
                    }
                }
                .accessibilityIdentifier("move.anyway")
                Button(SessionMoveClash.back, role: .cancel) {
                    clashMessage = nil
                    clashSeries = false
                }
            } message: {
                Text(clashMessage ?? "")
            }
            .alert(movePrompt ?? "", isPresented: Binding { movePrompt != nil } set: { if !$0 { movePrompt = nil } }) {
                Button("Back", role: .cancel) {}
                Button("Move") {
                    movePrompt = nil
                    Task { await commitSeries(overlap: false) }
                }
                .accessibilityIdentifier("move.series.confirm")
            }
        }
        .presentationDetents([.large])
    }

    private func save() {
        saving = true
        clashMessage = nil
        movePrompt = nil
        retried = false
        clashSeries = false
        Task {
            if scope == "all" && series {
                await previewSeries()
            } else {
                await commit(overlap: false)
            }
        }
    }

    private var singleInput: UpdateSessionInput {
        let local = Zoned.strings(day, timeZone: session.timezone)
        let clock = Zoned.strings(time, timeZone: session.timezone)
        return UpdateSessionInput(sessionId: session.id, date: local.date, startTime: clock.time,
                                  durationMinutes: Int(session.endsAt.timeIntervalSince(session.startsAt) / 60),
                                  capacity: session.capacity, note: session.note,
                                  courtStatus: session.courtStatus ?? "unknown", courtConfirmation: session.courtConfirmation)
    }

    private var seriesInput: OfferingMoveInput {
        let local = Zoned.strings(day, timeZone: session.timezone)
        let clock = Zoned.strings(time, timeZone: session.timezone)
        return OfferingMoveInput(offeringId: session.offeringId, startDate: local.date, startTime: clock.time)
    }

    private func movedText(_ notified: Int?, _ message: String?) -> String {
        if let message { return message }
        guard let count = notified, count > 0 else { return "Moved." }
        if kids { return count == 1 ? "Moved. 1 family is told." : "Moved. \(count) families are told." }
        return count == 1 ? "Moved. 1 person is told." : "Moved. \(count) people are told."
    }

    private func commit(overlap: Bool) async {
        var input = singleInput
        if overlap { input.allowOverlap = true }
        do throws(APIError) {
            let result: Notified = try await store.api.run(.sessionsMove, input)
            store.dataChanged()
            toasts.success(movedText(result.notified, result.message))
            dismiss()
            await reload()
        } catch {
            if SessionMoveClash.isClash(reason: error.reason), !retried {
                clashMessage = SessionMoveClash.message(for: error)
            } else {
                store.handle(error)
                toasts.error(error)
            }
        }
        saving = false
    }

    private func previewSeries() async {
        do throws(APIError) {
            let preview = try await store.api.run(.offeringsMoveDatesPreview, seriesInput)
            if !preview.text.isEmpty {
                movePrompt = preview.text
                saving = false
                return
            }
        } catch {
            if SessionMoveClash.isClash(reason: error.reason) {
                clashSeries = true
                clashMessage = SessionMoveClash.message(for: error)
            } else {
                store.handle(error)
                toasts.error(error)
            }
            saving = false
            return
        }
        await commitSeries(overlap: false)
    }

    private func commitSeries(overlap: Bool) async {
        saving = true
        var input = seriesInput
        if overlap { input.allowOverlap = true }
        do throws(APIError) {
            let result: Notified = try await store.api.run(.offeringsMoveDates, input)
            store.dataChanged()
            toasts.success(movedText(result.notified, result.message))
            dismiss()
            await reload()
        } catch {
            if SessionMoveClash.isClash(reason: error.reason), !retried {
                clashMessage = SessionMoveClash.message(for: error)
            } else {
                store.handle(error)
                toasts.error(error)
            }
        }
        saving = false
    }
}
