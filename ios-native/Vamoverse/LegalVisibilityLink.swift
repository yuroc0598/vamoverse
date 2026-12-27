import SwiftUI
import VamoKit

struct LegalVisibilityLink: View {
    @Environment(Navigator.self) private var navigator
    @Environment(SessionStore.self) private var session
    @State private var opened = false

    var body: some View {
        Button { opened = true } label: {
            EPRowLabel(title: "Who can find you", minHeight: EmeraldPearl.Geometry.cardRowHeight) { EPChevron() }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("legal.privacy.whoCanFindYou")
        .navigationDestination(isPresented: $opened) {
            Group {
                if let details = navigator.meStore.visible(for: meScope(session))?.details {
                    FindVisibilityScreen(current: details.findVisibility) { value, savedFor in
                        navigator.meStore.confirmFindVisibility(value, viewer: savedFor)
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .task { await navigator.meStore.refresh(session) }
        }
    }
}
