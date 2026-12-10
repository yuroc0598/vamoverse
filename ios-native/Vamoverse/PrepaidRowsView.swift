import SwiftUI
import VamoKit

struct PrepaidRowsView: View {
    let prepaid: ClientDetail.Prepaid
    var showUseBy = true

    var body: some View {
        ForEach(prepaid.rows) { row in
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(row.label).font(.subheadline)
                    Spacer(minLength: 12)
                    Text(row.text).font(.subheadline).multilineTextAlignment(.trailing)
                }
                if showUseBy, let useBy = row.useByText { Text(useBy).font(.caption).foregroundStyle(SagePaint.secondaryText) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("student.prepaid")
        }
    }
}
