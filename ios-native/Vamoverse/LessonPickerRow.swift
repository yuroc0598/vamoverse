import SwiftUI

/// A Menu picker that reads as a row, not an input: label left, current value plus a chevron right,
/// hairline below. Used where a boxed field would read broken (lesson-form Level over `levelSystem`).
struct LessonPickerRow<SelectionValue: Hashable, Content: View>: View {
    let label: String
    @Binding var selection: SelectionValue
    var identifier: String? = nil
    var labelWeight: Font.Weight = .regular
    var display: (SelectionValue) -> String
    @ViewBuilder var content: () -> Content

    var body: some View {
        Menu {
            Picker(label, selection: $selection) { content() }
        } label: {
            HStack(spacing: 8) {
                Text(label).font(.system(size: 14, weight: labelWeight)).foregroundStyle(EP.text(.primary, on: .white))
                Spacer()
                Text(display(selection)).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white))
                Image(systemName: "chevron.up.chevron.down").font(.footnote.weight(.semibold)).foregroundStyle(EP.text(.secondary, on: .white)).accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .overlay(alignment: .bottom) { Rectangle().fill(EP.hairline).frame(height: 1).accessibilityHidden(true) }
        }
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier ?? label)
    }
}
