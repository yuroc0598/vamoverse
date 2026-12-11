public enum SessionMoveClash {
    public static let title = "I’m busy then"
    public static let moveAnyway = "Move anyway"
    public static let back = "Back"

    public static func isClash(reason: String?) -> Bool {
        reason == "overlap_booked" || reason == "overlap_empty"
    }
}
