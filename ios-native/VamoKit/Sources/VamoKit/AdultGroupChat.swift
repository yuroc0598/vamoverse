import Foundation

extension GroupChat {
    public static func isAdultGroup(_ thread: Conversation.Thread) -> Bool { thread.kind == ChatList.adultGroupKind }
    public static func hasRecords(_ thread: Conversation.Thread) -> Bool { isGroup(thread) && !isAdultGroup(thread) }
}
