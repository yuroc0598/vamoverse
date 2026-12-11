import SwiftUI
import VamoKit

private struct CoachScopeKey: EnvironmentKey {
    static let defaultValue = CoachScopeProjection.all
}

extension EnvironmentValues {
    var coachScope: CoachScopeProjection {
        get { self[CoachScopeKey.self] }
        set { self[CoachScopeKey.self] = newValue }
    }
}

struct CoachScopeHost<Content: View>: View {
    let sides: CoachSidesRead
    @Binding var choice: CalendarChipChoice
    @ViewBuilder let content: (CoachScopeProjection) -> Content

    @Environment(SessionStore.self) private var session

    var body: some View {
        let resolved = CoachScopeBuilder.resolve(read: sides, viewer: checkoutScope(session) ?? "", choice: choice)
        VStack(spacing: 0) {
            if let scope = resolved.scope, scope.chips.count > 1 {
                EPGreenRegion(content: { AgendaChipBar(scope: scope, choice: $choice) }, bottomPadding: 10)
                    .padding(.top, EmeraldPearl.Geometry.controlsGap)
            }
            content(resolved.projection)
        }
    }
}
