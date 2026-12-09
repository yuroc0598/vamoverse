import SwiftUI
import VamoKit

struct CalendarGapScreen: View {
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        Group {
            if session.account?.isProvider == true, let scope = checkoutScope(session), let date = navigator.coachNav?.today {
                CalendarGapContent(scope: scope, date: date).id("\(scope)#\(date)")
            } else {
                ContentUnavailableView(CoachCalendarChrome.gapUnavailable, systemImage: "lock")
            }
        }
        .navigationTitle(CoachCalendarChrome.gapTitle)
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct CalendarGapContent: View {
    let scope: String
    let date: String
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator
    @Environment(Toasts.self) private var toasts
    @State private var machine = AvailabilityGapMachine()

    private var window: String { "\(scope)#\(date)" }

    private func live() -> String? {
        guard session.account?.isProvider == true, let current = navigator.coachNav?.today else { return nil }
        return checkoutScope(session).map { "\($0)#\(current)" }
    }

    var body: some View {
        let reread = machine.rereadToken
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(GapSnapshot.choices.enumerated()), id: \.element) { index, choice in
                    if index > 0 { Divider().padding(.leading, 16) }
                    Button { choose(choice) } label: {
                        HStack {
                            Text("\(choice) min")
                            Spacer(minLength: 8)
                            if machine.selection == choice { Image(systemName: "checkmark").accessibilityHidden(true) }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(machine.phase != .ready || machine.busy)
                    .accessibilityAddTraits(machine.selection == choice ? .isSelected : [])
                    .accessibilityIdentifier("calendar.gap.\(choice)")
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 4)
            .background(EP.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
            .padding(.horizontal, 16)
            .padding(.top, 12)
            if let message = machine.message {
                SageCopy { Text(message).accessibilityIdentifier("calendar.gap.message") }
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
            }
        }
        .overlay { if machine.phase == .loading { ProgressView() } }
        .refreshable { if machine.requestReread(current: live()) { await read() } }
        .task { await start() }
        .task(id: reread) { if reread > 0 { await read() } }
        .onChange(of: live()) { _, now in if now != window { machine.open(scope: nil) } }
        .onDisappear { machine.open(scope: nil) }
    }

    private func start() async {
        guard machine.scope != window, live() == window else { return }
        machine.open(scope: window)
        await read()
    }

    private func read() async {
        guard let token = machine.beginRead(current: live()) else { return }
        do throws(APIError) {
            let result = try await session.api.run(.availabilityDays, AvailabilityInput(from: date, to: date, role: nil))
            machine.applyRead(result, token: token, current: live())
        } catch {
            let effect = machine.readFailed(token: token, current: live())
            guard effect == .needsReread || effect == .keptCurrent else { return }
            session.handle(error)
            toasts.error(error)
        }
    }

    private func choose(_ choice: Int) {
        guard let dispatch = machine.begin(choice, current: live()) else { return }
        Task { await write(dispatch) }
    }

    private func write(_ dispatch: AvailabilityGapMachine.Dispatch) async {
        guard machine.mayDispatch(dispatch, current: live()) else {
            machine.abandon(dispatch)
            return
        }
        let result: Result<AvailabilityGapResult, APIError>
        do throws(APIError) {
            result = .success(try await session.api.run(.availabilitySetGap, AvailabilitySetGapInput(gapMinutes: dispatch.gapMinutes, revision: dispatch.revision, range: AvailabilityRange(from: date, to: date))))
        } catch {
            result = .failure(error)
        }
        let effect = machine.finish(id: dispatch.id, outcome: AvailabilityGapMachine.classify(result), current: live())
        if effect == .saved { toasts.success("Saved") }
        if case .failure(let error) = result, effect == .needsReread {
            session.handle(error)
            toasts.error(error)
        }
    }
}
