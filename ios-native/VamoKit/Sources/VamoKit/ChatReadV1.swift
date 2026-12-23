import Foundation

extension APIClient {
    public func readConversation(threadId: String) async throws(APIError) -> Conversation {
        var thread: Conversation.Thread?
        var messages: [ChatMessage] = []
        var cursor: String? = nil
        repeat {
            let page: Conversation = try await run(.listMessages, ListMessagesInput(threadId: threadId, cursor: cursor))
            if thread == nil { thread = page.thread }
            messages.append(contentsOf: page.messages)
            cursor = page.nextCursor
        } while cursor != nil
        guard let thread else { throw APIError(code: "internal", message: APIError.fallbackMessage, status: 200) }
        let fresh = Conversation(thread: thread, messages: messages)
        if let last = messages.last {
            Task { try? await self.run(.setReadPosition, SetReadPositionInput(threadId: threadId, throughMessageId: last.id)) }
        }
        return fresh
    }
}
