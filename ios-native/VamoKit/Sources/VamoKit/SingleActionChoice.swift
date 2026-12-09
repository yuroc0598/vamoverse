public enum SingleActionChoice: Sendable, Equatable {
    case hidden
    case direct
    case menu

    public static func resolve(count: Int) -> SingleActionChoice {
        count <= 0 ? .hidden : (count == 1 ? .direct : .menu)
    }
}
