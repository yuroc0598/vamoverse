import SwiftUI
import VamoKit

struct InviteSentScreen: View {
    let sent: InviteSent
    let done: @MainActor () -> Void
    @Environment(Navigator.self) private var navigator

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Invite sent", back: { navigator.pop() })
        }) {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(sent.heading).font(.subheadline.weight(.bold)).accessibilityIdentifier("invite.sent.heading")
                        Text(sent.waiting).font(.subheadline).accessibilityIdentifier("invite.sent.waiting")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .accessibilityElement(children: .combine)
                    VStack(spacing: 4) {
                        ForEach(sent.rows, id: \.label) { row in
                            HStack(alignment: .firstTextBaseline) {
                                Text(row.label).font(.subheadline)
                                Spacer(minLength: 12)
                                Text(row.value).font(.subheadline).multilineTextAlignment(.trailing)
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("invite.sent.\(row.label.lowercased())")
                        }
                    }
                    Button { done() } label: { Text(InviteSent.done).fontWeight(.semibold).frame(maxWidth: .infinity, minHeight: 44) }
                        .buttonStyle(EPButtonStyle(role: .primary))
                        .accessibilityIdentifier("invite.sent.done")
                .padding(16)
            }
        }
        }
    }
}
