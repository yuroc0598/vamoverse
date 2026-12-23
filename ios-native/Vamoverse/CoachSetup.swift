import SwiftUI
import VamoKit

struct CoachSetupCard: View {
    let setup: CoachSetup
    let open: @MainActor (AppLink) -> Void
    var close: (@MainActor () -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(setup.title).font(.headline)
                Spacer()
                if let close {
                    Button { close() } label: { Image(systemName: "xmark") }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Close")
                        .accessibilityIdentifier("setup.close")
                }
            }
            ForEach(setup.items) { item in row(item) }
        }
        .padding(14)
        .background(SagePaint.card, in: RoundedRectangle(cornerRadius: 14))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("coachSetup")
    }

    private func row(_ item: CoachSetup.Item) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: item.done ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(item.done ? SagePaint.positive : Color.secondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(item.title).font(.subheadline.weight(.medium)).strikethrough(item.done)
                if let text = item.text { Text(text).font(.caption).foregroundStyle(SagePaint.secondaryText) }
                if let options = item.options, !options.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(options, id: \.self) { option in
                            Button(option.label) { open(AppLink.parse(option.href)) }
                                .buttonStyle(.bordered)
                                .controlSize(.small)
                                .accessibilityIdentifier("setup.option.\(option.label)")
                        }
                    }
                }
                if item.key == "share", let share = setup.share {
                    ShareLink(item: share.url, message: share.text.map { Text($0) }) { Label(share.label, systemImage: "square.and.arrow.up") }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .accessibilityIdentifier("setup.share")
                } else if let label = item.actionLabel, let href = item.href, item.options?.isEmpty ?? true {
                    Button(label) { open(AppLink.parse(href)) }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .accessibilityIdentifier("setup.action.\(item.key)")
                }
            }
        }
    }
}

struct CoachSetupSection: View {
    @Binding var setup: CoachSetup?
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        if let current = setup {
            Section {
                CoachSetupCard(setup: current, open: { navigator.open($0, isProvider: true) }, close: { Task { await close() } })
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
        }
    }

    private func close() async {
        setup = nil
        _ = try? await session.api.run(.dismissCoachSetup, NoInput())
    }
}
