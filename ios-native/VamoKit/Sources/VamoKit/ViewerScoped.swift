import Foundation

public struct ViewerScoped<Value: Sendable>: Sendable {
    public let viewer: String
    public private(set) var value: Value

    public init(viewer: String, value: Value) {
        self.viewer = viewer
        self.value = value
    }

    public func visible(for current: String?) -> Value? {
        current == viewer ? value : nil
    }

    public mutating func apply(_ refreshed: Value?, current: String?) {
        guard let refreshed, current == viewer else { return }
        value = refreshed
    }
}
