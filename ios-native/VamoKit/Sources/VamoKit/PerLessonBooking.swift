public extension SessionPage {
    var paysPerLesson: Bool { session.kind == "private" || session.kind == "hitting" }

    var listedBookings: [ExistingBooking] {
        guard session.kind == "hitting" else { return activeBooking.map { [$0] } ?? [] }
        return bookings.filter { Booking.openStatuses.contains($0.status) }
    }

    var bookableFamily: [Player] {
        guard session.kind == "hitting" else { return family }
        let bookedIds = Set(listedBookings.compactMap(\.playerId))
        return family.filter { !bookedIds.contains($0.id) }
    }

    var hasBookableOthers: Bool {
        guard bookable, !listedBookings.isEmpty, session.kind != "private" else { return false }
        let bookedIds = Set(bookings.filter { Booking.openStatuses.contains($0.status) }.compactMap(\.playerId))
        return family.filter { !bookedIds.contains($0.id) }.contains {
            $0.eligibility?.eligible != false || $0.eligibility?.reason == "rating_or_tier_missing"
        }
    }

    var showsBookPanel: Bool {
        guard bookable else { return false }
        if listedBookings.isEmpty { return true }
        return session.kind == "hitting" && !session.isFull && bookableFamily.contains {
            $0.eligibility?.eligible != false || $0.eligibility?.reason == "rating_or_tier_missing"
        }
    }

    func bookingPlayerSelection(_ requested: [String]) -> [String] {
        let available = Set(bookableFamily.map(\.id))
        var seen: Set<String> = []
        let known = requested.filter { available.contains($0) && seen.insert($0).inserted }
        return paysPerLesson && known.count > 1 ? [] : known
    }
}
