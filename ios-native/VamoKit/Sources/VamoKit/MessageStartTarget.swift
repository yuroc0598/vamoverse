public enum MessageStartTarget {
    public static func input(kind: String, offeringId: String, bookedPlayerIds: [String]) -> StartThreadInput {
        if kind == "private", let playerId = bookedPlayerIds.first {
            return StartThreadInput(playerId: playerId)
        }
        return StartThreadInput(offeringId: offeringId)
    }
}
