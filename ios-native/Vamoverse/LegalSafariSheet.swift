import SwiftUI
import VamoKit

struct LegalDocumentScreen: View {
    let document: LegalDocument
    @Environment(\.dismiss) private var dismiss

    private var text: LegalText.Document? { LegalText.document(title: document.title) }

    var body: some View {
        VStack(spacing: 0) {
            AccountPageHeader(title: document.displayTitle, back: { dismiss() }, backId: "legal.document.back")
            ScrollView {
                if let text {
                    WhiteCard(rows: [AnyView(legalBody(text))])
                        .padding(.vertical, 12)
                }
            }
            .background(EP.syslineCard.ignoresSafeArea())
        }
        .tint(EP.ink)
        .environment(\.colorScheme, .light)
        .background(EP.syslineCard.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .accessibilityIdentifier("legal.document.\(document.title.lowercased())")
    }

    private func legalBody(_ text: LegalText.Document) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(text.effective)
                .font(.footnote)
                .epText(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            ForEach(Array(text.sections.enumerated()), id: \.offset) { _, section in
                VStack(alignment: .leading, spacing: 6) {
                    EPSectionHeading(section.label, uppercased: false)
                        .padding(.horizontal, -EmeraldPearl.Geometry.sheetPadding)
                    ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in
                        switch block {
                        case .paragraph(let words):
                            Text(words)
                                .font(.subheadline)
                                .epText(.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        case .bullets(let items):
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(items, id: \.self) { item in
                                    Text("• \(item)")
                                        .font(.subheadline)
                                        .epText(.primary)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                    }
                    if document.title == "Privacy" && section.label == "6. Who sees what" {
                        LegalVisibilityLink()
                    }
                }
            }
        }
    }
}
