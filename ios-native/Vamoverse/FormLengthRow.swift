import SwiftUI
import VamoKit

struct FormLengthRow: View {
    @Binding var selection: Int
    var options = [60, 90, 120]
    var identifier: String? = nil
    var labelWeight: Font.Weight = .regular
    var inCard = false
    @State private var expanded = false

    private var rowID: String { identifier ?? "Length" }

    private var valueText: String { "\(selection) min" }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("Length")
                    .font(.system(size: 14, weight: labelWeight))
                    .foregroundStyle(EP.text(.primary, on: .white))
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    expanded.toggle()
                    if expanded { NotificationCenter.default.post(name: .formRowExpanded, object: rowID) }
                } label: {
                    Text(valueText)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(EP.text(.primary, on: .white))
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .frame(minHeight: 44)
                        .background(expanded ? EP.tintMint : Color(hex: 0xEEF1F0), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Length")
                .accessibilityIdentifier(identifier ?? "Length")
                .accessibilityAddTraits(expanded ? .isSelected : [])
                .onReceive(NotificationCenter.default.publisher(for: .formRowExpanded)) { note in
                    if (note.object as? String) != rowID { expanded = false }
                }
            }
            .frame(minHeight: 48)
            .padding(.horizontal, inCard ? 13 : 0)
            if expanded {
                if inCard {
                    Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(options.enumerated()), id: \.element) { index, option in
                        if index > 0 {
                            Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline)
                                .padding(.horizontal, inCard ? 13 : 0)
                                .accessibilityHidden(true)
                        }
                        Button {
                            selection = option
                            expanded = false
                        } label: {
                            HStack {
                                Text("\(option) min")
                                    .font(.subheadline)
                                    .foregroundStyle(EP.text(.primary, on: .white))
                                Spacer()
                                if option == selection {
                                    Image(systemName: "checkmark")
                                        .font(.footnote.weight(.semibold))
                                        .foregroundStyle(EP.text(.primary, on: .white))
                                        .accessibilityHidden(true)
                                }
                            }
                            .frame(maxWidth: .infinity, minHeight: 53, alignment: .leading)
                            .padding(.leading, inCard ? 15 : 0)
                            .padding(.trailing, inCard ? 19 : 0)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("\(identifier ?? "Length").\(option)")
                    }
                    if inCard {
                        Color.clear.frame(height: 13)
                    }
                }
            }
        }
    }
}
