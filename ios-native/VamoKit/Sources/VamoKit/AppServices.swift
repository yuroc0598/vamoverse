import Foundation

public struct RegisterDeviceInput: Encodable, Sendable {
    public let token: String
    public let environment: String
    public init(token: String, environment: String) { self.token = token; self.environment = environment }
}

public struct DeviceTokenInput: Encodable, Sendable {
    public let token: String
    public init(token: String) { self.token = token }
}

extension Call where Input == RegisterDeviceInput, Output == DeviceRegistered { public static var registerDevice: Self { .init(.registerDevice) } }
extension Call where Input == DeviceTokenInput, Output == Ignored { public static var unregisterDevice: Self { .init(.unregisterDevice) } }

public func deviceTokenHex(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
}

public enum PushPayload {
    public static func link(from userInfo: [AnyHashable: Any]) -> AppLink {
        guard let path = userInfo["link"] as? String, !path.isEmpty else { return .home }
        return AppLink.parse(path)
    }
}

public struct PendingAction: Decodable, Sendable, Equatable, Identifiable {
    public struct Item: Decodable, Sendable, Equatable {
        public let command: String
        public let description: String
        public let note: String
    }

    public let id: String
    public let actions: [Item]
}

public struct AssistantLine: Decodable, Sendable, Equatable {
    public let role: String
    public let text: String
    public init(role: String, text: String) { self.role = role; self.text = text }
}

public struct AssistantHistory: Decodable, Sendable, Equatable {
    public let enabled: Bool
    public let messages: [AssistantLine]
    public let pendingAction: PendingAction?
}

public struct AssistantReply: Decodable, Sendable, Equatable {
    public let reply: String
    public let pendingAction: PendingAction?
}

public struct AssistantOutcomes: Decodable, Sendable, Equatable {
    public struct Outcome: Decodable, Sendable, Equatable {
        public let summary: String
        public let ok: Bool
        public let message: String
    }

    public let outcomes: [Outcome]
}

public struct AssistantSendInput: Encodable, Sendable {
    public let text: String
    public init(text: String) { self.text = text }
}

public struct AssistantResolveInput: Encodable, Sendable {
    public let actionId: String
    public let decision: String
    public init(actionId: String, decision: String) { self.actionId = actionId; self.decision = decision }
}

extension Call where Input == NoInput, Output == AssistantHistory { public static var listAssistantMessages: Self { .init(.listAssistantMessages) } }
extension Call where Input == AssistantSendInput, Output == AssistantReply { public static var sendAssistantMessage: Self { .init(.sendAssistantMessage) } }
extension Call where Input == AssistantResolveInput, Output == AssistantOutcomes { public static var resolveAssistantAction: Self { .init(.resolveAssistantAction) } }
extension Call where Input == NoInput, Output == Ignored { public static var clearAssistant: Self { .init(.clearAssistant) } }
