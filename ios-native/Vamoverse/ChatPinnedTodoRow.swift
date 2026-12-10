import SwiftUI
import VamoKit

struct ChatPinnedTodoRow: View {
    let pinned: TodoThread.Pinned
    let open: @MainActor () -> Void

    var body: some View {
        Button(action: open) {
            HStack(alignment: .center, spacing: ChatLook.rowSpacing) {
                ZStack(alignment: .topTrailing) {
                    RoundedRectangle(cornerRadius: ChatLook.rowAvatarSize * 0.25, style: .continuous)
                        .fill(EP.green)
                        .frame(width: ChatLook.rowAvatarSize, height: ChatLook.rowAvatarSize)
                        .overlay { Image(systemName: "checklist").font(.system(size: 22, weight: .semibold)).foregroundStyle(EP.white) }
                    if pinned.count > 0 {
                        Text(pinned.count > 99 ? "99+" : String(pinned.count)).font(.caption2.bold()).foregroundStyle(EP.white)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Capsule().fill(EP.green))
                            .overlay(Capsule().strokeBorder(EP.white, lineWidth: 2))
                            .offset(x: 6, y: -4)
                            .accessibilityLabel("\(pinned.count) open to-dos")
                            .accessibilityIdentifier("chat.todo.count")
                    }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(TodoThreadCopy.title).font(.system(size: ChatLook.titleSize, weight: .bold)).epText(.primary).lineLimit(1)
                    Text(pinned.preview).font(.system(size: ChatLook.previewSize)).epText(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 4) {
                    HStack(spacing: 3) {
                        Image(systemName: "pin.fill").font(.system(size: 11)).accessibilityHidden(true)
                        Text(TodoThreadCopy.pinned).font(.system(size: 11, weight: .semibold))
                    }
                    .epText(.secondary)
                    if let at = pinned.at {
                        Text(TodoThreadLayout.moment(at, now: Date(), timeZone: TimeZone(identifier: defaultTimeZone) ?? .current))
                            .font(.system(size: ChatLook.timeSize)).epText(.secondary)
                    }
                }
            }
            .frame(minHeight: 76)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chat.todo")
        .epRow()
        .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: EmeraldPearl.Geometry.sheetPadding))
    }
}
