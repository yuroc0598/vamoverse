import SwiftUI
import VamoKit

struct LegalDocumentScreen: View {
    let document: LegalDocument
    @Environment(\.dismiss) private var dismiss

    private var sections: [(label: String, text: String)] {
        switch document.title {
        case "Terms":
            return [("Tour example", "No bookings or payments leave this tour. The live service terms are not shown here.")]
        case "Privacy":
            return [("Tour example", "Only synthetic names and activity appear in this draft. Kids are not searchable.")]
        default:
            return []
        }
    }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: document.title, back: { dismiss() })
        }) {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ForEach(Array(sections.enumerated()), id: \.offset) { _, section in
                        VStack(alignment: .leading, spacing: 6) {
                            EPSectionHeading(section.label)
                            Text(section.text)
                                .font(.subheadline)
                                .epText(.primary)
                                .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .padding(.vertical, 12)
            }
        }
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("legal.document.\(document.title.lowercased())")
    }
}
