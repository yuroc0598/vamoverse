import SwiftUI
import VamoKit

/// Swipe-to-remove court row. The red Remove parks BEHIND the row in a
/// ZStack while the row content stays full-bleed and opaque on top, so
/// Remove is invisible and untappable at rest and exactly 88pt is exposed
/// flush at the trailing edge when open. A drag-end timestamp swallows the
/// same touch's Button tap so drag-to-close can never fall through to Rename.
struct CourtSwipeRow<Content: View>: View {
    @Binding var openId: String?
    let courtId: String
    let onTap: () -> Void
    let onRemoveTap: () -> Void
    let content: () -> Content
    @GestureState private var dragX: CGFloat = 0
    @State private var showRemoveConfirm = false
    @State private var dragEndedAt: Date? = nil
    let confirmTitle: String
    let removeMessage: String

    init(openId: Binding<String?>, courtId: String, onTap: @escaping () -> Void, onRemoveTap: @escaping () -> Void, content: @escaping () -> Content, confirmTitle: String, removeMessage: String = "It comes off Where I teach on my page. I can add it again later.") {
        _openId = openId
        self.courtId = courtId
        self.onTap = onTap
        self.onRemoveTap = onRemoveTap
        self.content = content
        self.confirmTitle = confirmTitle
        self.removeMessage = removeMessage
    }

    private var isOpen: Bool { openId == courtId }
    private var shown: CGFloat { (isOpen ? -88 : 0) + dragX }

    var body: some View {
        ZStack {
        ZStack(alignment: .trailing) {
            HStack(spacing: 0) {
                Spacer(minLength: 0)
                Button { showRemoveConfirm = true } label: {
                    Text("Remove").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 88)
                        .frame(maxHeight: .infinity)
                }
                .buttonStyle(.plain)
                .background(Color(red: 0.85, green: 0.18, blue: 0.13))
                .accessibilityHidden(!isOpen)
            }
            .background(EP.white)
            Button {
                if let ended = dragEndedAt, Date().timeIntervalSince(ended) < 0.75 {
                    dragEndedAt = nil
                    return
                }
                dragEndedAt = nil
                if isOpen { openId = nil } else { onTap() }
            } label: {
                content()
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .frame(minHeight: 44)
                    .lineLimit(1)
                    .background(EP.white)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .offset(x: min(0, max(-88, shown)))
        }
        .frame(minHeight: 44)
        .clipped()
        .contentShape(Rectangle())
        .accessibilityAction(named: "Remove") { showRemoveConfirm = true }
        .highPriorityGesture(
            DragGesture(minimumDistance: 12)
                .updating($dragX) { value, state, _ in
                    if abs(value.translation.width) > abs(value.translation.height) {
                        let base: CGFloat = isOpen ? -88 : 0
                        state = min(0, max(-88, base + value.translation.width)) - base
                    }
                }
                .onEnded { value in
                    guard abs(value.translation.width) > abs(value.translation.height) else { return }
                    dragEndedAt = Date()
                    withAnimation(.spring(response: 0.25)) {
                        if value.translation.width < -30 { openId = courtId }
                        else if value.translation.width > 20 { openId = nil }
                        else if isOpen { openId = courtId } else { openId = nil }
                    }
                }
        )
        .confirmCardCover(isPresented: $showRemoveConfirm) {
            EPConfirmCard(
                title: confirmTitle,
                message: removeMessage,
                actionLabel: "Remove",
                cardId: "court.remove.card",
                goId: "court.remove.go",
                backId: "court.remove.back",
                onAction: { onRemoveTap() },
                onBack: { showRemoveConfirm = false },
                backLabel: "Keep"
            )
        }
        }
    }
}
