import SwiftUI
import VamoKit

struct AccountPageHeader: View {
    let title: String
    let back: () -> Void
    var backId = "epPageBack"

    var body: some View {
        HStack(spacing: 0) {
            Button(action: back) {
                Image(systemName: "chevron.left")
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(Color.primary)
                    .frame(width: 44, height: 44)
                    .accessibilityHidden(true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Back")
            .accessibilityIdentifier(backId)
            Spacer(minLength: 0)
            Text(title)
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(Color.primary)
                .accessibilityIdentifier("epPageTitle")
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            Color.clear.frame(width: 44, height: 44).accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, minHeight: 52)
    }
}

struct AccountSectionTitle: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 13))
            .foregroundStyle(SagePaint.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .accessibilityAddTraits(.isHeader)
    }
}
