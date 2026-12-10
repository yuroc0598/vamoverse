import SwiftUI
import VamoKit

struct EPSheetPresentation: ViewModifier {
    var height: CGFloat? = nil

    func body(content: Content) -> some View {
        content
            .presentationDetents(height.map { [.height($0)] } ?? [.large])
            .presentationDragIndicator(.hidden)
            .presentationCornerRadius(EmeraldPearl.Geometry.modalRadius)
            .presentationBackground(EP.white)
    }
}

extension View {
    func epSheetPresentation(height: CGFloat? = nil) -> some View {
        modifier(EPSheetPresentation(height: height))
    }
}
