import SwiftUI
import VamoKit

struct ChatThreadThumb: View {
    let thread: MessageThread
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if scheme == .light, ChatList.isGroup(thread.kind), !thread.photoTiles.isEmpty {
            ChatTileGrid(tiles: thread.photoTiles)
        } else {
            ChatRowAvatar(thread: thread)
        }
    }
}

private struct ChatTileGrid: View {
    let tiles: [ThreadPhotoTile]

    private var columns: Int { tiles.count == 1 ? 1 : 2 }
    private var side: CGFloat { (ChatLook.rowAvatarSize - 4 - CGFloat(columns - 1)) / CGFloat(columns) }

    var body: some View {
        VStack(spacing: 1) {
            ForEach(0..<columns, id: \.self) { row in
                HStack(spacing: 1) {
                    ForEach(0..<columns, id: \.self) { column in
                        tile(row * columns + column)
                    }
                }
            }
        }
        .padding(2)
        .frame(width: ChatLook.rowAvatarSize, height: ChatLook.rowAvatarSize)
        .background(Color(hex: 0xE4E6E7), in: RoundedRectangle(cornerRadius: ChatLook.rowAvatarCorner, style: .continuous))
        .accessibilityHidden(true)
    }

    @ViewBuilder private func tile(_ index: Int) -> some View {
        if index < tiles.count {
            if tiles[index].photoUrl != nil {
                Avatar(name: "", photoUrl: tiles[index].photoUrl, size: side, corner: 2)
            } else {
                RoundedRectangle(cornerRadius: 2, style: .continuous).fill(Color(hex: 0xD3D5D8)).frame(width: side, height: side)
            }
        } else {
            Color.clear.frame(width: side, height: side)
        }
    }
}
