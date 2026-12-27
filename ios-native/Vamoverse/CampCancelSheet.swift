import SwiftUI
import VamoKit

struct CampCancelSheet: View {
    let model: CampCancelModel.Model
    var notice: String? = nil
    var busy = false
    let onConfirm: (CampCancelReason?, String) -> Void
    let onKeep: () -> Void
    @State private var reason: CampCancelReason?
    @State private var note = ""
    @State private var error: String?
    @State private var familiesOpen: Bool
    @Environment(\.dismiss) private var dismiss

    init(model: CampCancelModel.Model, notice: String? = nil, busy: Bool = false, onConfirm: @escaping (CampCancelReason?, String) -> Void, onKeep: @escaping () -> Void) {
        self.model = model
        self.notice = notice
        self.busy = busy
        self.onConfirm = onConfirm
        self.onKeep = onKeep
        _familiesOpen = State(initialValue: model.familiesOpen)
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { proxy in
                Form {
                Section {
                    Text(model.title).font(.headline).accessibilityIdentifier("campCancel.title")
                    Text(model.what).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    Text(model.told).font(.subheadline).accessibilityIdentifier("campCancel.told")
                    ForEach(model.extra, id: \.self) { line in Text(line).font(.subheadline) }
                    if let cardLine = model.cardLine { Text(cardLine).font(.subheadline) }
                    if let coachLine = model.coachLine { Text(coachLine).font(.subheadline) }
                }
                if !model.families.isEmpty {
                    Section {
                        DisclosureGroup(model.familiesTitle, isExpanded: $familiesOpen) {
                            ForEach(Array(model.families.enumerated()), id: \.offset) { _, family in
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(family.name).font(.subheadline.weight(.medium))
                                    ForEach(Array(family.lines.enumerated()), id: \.offset) { _, line in
                                        Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                        }
                        .accessibilityIdentifier("campCancel.families")
                    }
                }
                if !model.empty {
                    Section(header: SageHeader("Reason")) {
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                            ForEach(CampCancelReason.allCases, id: \.self) { value in
                                Button {
                                    reason = value
                                    error = nil
                                } label: {
                                    Label(value.label, systemImage: CampCancelSheet.icon(value))
                                        .font(.subheadline)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.vertical, 10)
                                        .padding(.horizontal, 12)
                                }
                                .buttonStyle(.bordered)
                                .tint(reason == value ? SagePaint.destructive : .secondary)
                                .accessibilityIdentifier("campCancel.reason.\(value.rawValue)")
                            }
                        }
                        Text(model.reasonSees).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        if reason != nil {
                            KeypadField(label: CampCancelReason.noteLabel, placeholder: "", text: $note, alignment: .natural, keyboard: .default, focusOnAppear: false,
                                        capitalization: .sentences, identifier: "campCancel.note")
                                .id("campCancel.noteField")
                                .onAppear {
                                    withAnimation { proxy.scrollTo("campCancel.noteField", anchor: .center) }
                                }
                        }
                        if let error { Text(error).font(.subheadline).foregroundStyle(SagePaint.destructive).accessibilityIdentifier("campCancel.error") }
                    }
                }
                if let notice { Section { Text(notice).font(.subheadline).accessibilityIdentifier("campCancel.notice") } }
            }
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: 12) {
                    Button(role: .destructive) { confirm() } label: { Text(model.redLabel).frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent)
                        .tint(SagePaint.destructive)
                        .controlSize(.large)
                        .disabled(busy)
                        .accessibilityIdentifier("campCancel.confirm")
                    Button(model.keepLabel) { dismiss(); onKeep() }
                        .buttonStyle(.bordered)
                        .controlSize(.large)
                        .disabled(busy)
                        .accessibilityIdentifier("campCancel.keep")
                }
                .padding()
                .background(.bar)
            }
            }
        }
    }

    private func confirm() {
        if model.empty {
            onConfirm(nil, "")
            return
        }
        if let problem = CampCancelReason.error(value: reason, note: note) {
            error = problem
            return
        }
        error = nil
        onConfirm(reason, note.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    static func icon(_ value: CampCancelReason) -> String {
        switch value {
        case .court: return "building.columns"
        case .weather: return "cloud.rain"
        case .sick: return "thermometer"
        case .injury: return "bandage"
        case .work: return "briefcase"
        case .other: return "ellipsis"
        }
    }
}
