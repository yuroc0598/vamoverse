import SwiftUI
import VamoKit

struct ChatThreadThumb: View {
    let thread: MessageThread
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if scheme == .light, ChatList.isGroup(thread.kind) {
            ZStack {
                Circle().fill(EP.tintMint)
                Image(systemName: "person.2.fill").font(.system(size: 22)).foregroundStyle(EP.green)
            }
            .frame(width: ChatLook.rowAvatarSize, height: ChatLook.rowAvatarSize)
            .accessibilityHidden(true)
        } else {
            ChatRowAvatar(thread: thread)
        }
    }
}
