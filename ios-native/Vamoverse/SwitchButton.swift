import SwiftUI
import VamoKit

struct SwitchButton: View {
    let on: Bool
    let action: () -> Void
    var label = "Toggle"

    var body: some View {
        Button(action: action) {
            ZStack(alignment: on ? .trailing : .leading) {
                Capsule()
                    .fill(on ? EP.green : Color.gray.opacity(0.35))
                    .frame(width: 51, height: 31)
                Circle()
                    .fill(Color.white)
                    .frame(width: 27, height: 27)
                    .padding(2)
                    .shadow(radius: 1)
            }
        }
        .buttonStyle(.borderless)
        .animation(.easeInOut(duration: 0.15), value: on)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(label)
        .accessibilityValue(on ? "On" : "Off")
        .accessibilityAddTraits(.isButton)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
