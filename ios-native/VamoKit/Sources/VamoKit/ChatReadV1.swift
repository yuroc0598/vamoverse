import Foundation

extension APIClient {
    public func readConversation(threadId: String) async throws(APIError) -> Conversation {
        let person = await signIn?()
        let read = try await run(.listMessages, ListMessagesInput(threadId: threadId))
        let samePerson: @Sendable () async -> Bool = { await self.signIn?() == person }
        let newest = read.messages.last
        Task {
            if let newest {
                _ = try? await self.run(.setReadPosition, SetReadPositionInput(threadId: threadId, throughMessageId: newest.id), stillCurrent: samePerson)
            } else {
                _ = try? await self.run(.markThreadUnread, ThreadUnreadInput(threadId: threadId, unread: false), stillCurrent: samePerson)
            }
        }
        return Conversation(thread: read.thread, messages: read.messages)
    }
}
