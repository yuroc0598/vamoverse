public enum CourtRename {
    public static func renameInput(court: Court, name: String) -> CourtInput? {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return CourtInput(name: trimmed, address: court.address, notes: court.notes, bookingUrl: court.bookingUrl,
                          bookingNote: court.bookingNote, id: court.id, active: court.active)
    }
}
