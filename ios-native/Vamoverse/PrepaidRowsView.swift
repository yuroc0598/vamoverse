import SwiftUI
import VamoKit

/// The PREPAID rows shared by the Student screen and the frame-57 adult profile: label left, "6 of 10 left" right, optional use-by caption.
struct PrepaidRowsView: View {
    let prepaid: ClientDetail.Prepaid

    var body: some View {
        ForEach(prepaid.rows) { row in
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(row.label).font(.subheadline)
                    Spacer(minLength: 12)
                    Text(row.text).font(.subheadline).multilineTextAlignment(.trailing)
                }
                if let useBy = row.useByText { Text(useBy).font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("student.prepaid")
        }
    }
}
