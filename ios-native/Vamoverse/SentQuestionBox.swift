import SwiftUI
import VamoKit

struct SentQuestionBox: View {
    let title: String
    let message: String
    let options: [(id: String, label: String)]
    let backTitle: String
    let onPick: (String) -> Void
    let onBack: () -> Void

    var body: some View {
        MoveOverlay {
            VStack(spacing: 0) {
                Text(title)
                    .font(.title3.bold())
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .background(EP.headerMint)
                    .clipShape(UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
                    .accessibilityIdentifier("money.ask.title")
                VStack(alignment: .leading, spacing: 12) {
                    Text(message)
                        .font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("money.ask.message")
                    if options.count == 1, let only = options.first {
                        Button(only.label) { onPick(only.id) }
                            .buttonStyle(EPButtonStyle(role: .primary, minHeight: 48))
                            .accessibilityIdentifier("money.ask.yes")
                    } else {
                        ForEach(options, id: \.id) { option in
                            MoveBoxButton(title: option.label, style: .green) { onPick(option.id) }
                                .accessibilityIdentifier("money.ask.\(option.id)")
                        }
                    }
                    MoveBoxButton(title: backTitle, style: .green) { onBack() }
                        .accessibilityIdentifier("money.ask.back")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
    }
}
