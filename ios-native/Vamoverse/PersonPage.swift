import SwiftUI
import VamoKit

struct PersonSheet<Content: View>: View {
    let content: Content
    var minHeight: CGFloat? = nil

    init(minHeight: CGFloat? = nil, @ViewBuilder content: () -> Content) {
        self.minHeight = minHeight
        self.content = content()
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16)
            .padding(.top, 20)
            .padding(.bottom, 32)
            .frame(minHeight: minHeight, alignment: .top)
            .background(
                UnevenRoundedRectangle(topLeadingRadius: 22, topTrailingRadius: 22)
                    .fill(Color(hex: 0xF4F7F6))
                    .ignoresSafeArea(edges: .bottom)
            )
    }
}

struct PersonChips: View {
    let chips: [String]

    var body: some View {
        if !chips.isEmpty {
            HStack(spacing: 8) {
                ForEach(chips, id: \.self) { chip in
                    Text(chip)
                        .font(.subheadline)
                        .foregroundStyle(Color.white.opacity(0.9))
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                        .background(Capsule().fill(Color.white.opacity(0.15)))
                }
            }
            .accessibilityIdentifier("person.chips")
        }
    }
}

struct PersonBackButton: View {
    let dismiss: DismissAction

    var body: some View {
        Button { dismiss() } label: {
            Image(systemName: "chevron.left")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
                .accessibilityHidden(true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
    }
}

struct PersonBar<Trailing: View>: View {
    let dismiss: DismissAction
    let backId: String
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack {
            PersonBackButton(dismiss: dismiss)
                .accessibilityIdentifier(backId)
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(MeProfileLook.topGreen.ignoresSafeArea(edges: .top))
    }
}
