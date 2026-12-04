import Foundation

public enum PrepaidLesson {
    public static let tag = "Prepaid"

    public static func optionLabel(left: Int) -> String { "Use a prepaid lesson (\(left) left)" }

    public static func available(credits: Int, playerCount: Int, full: Bool, eligible: Bool) -> Bool {
        credits > 0 && playerCount == 1 && !full && eligible
    }

    public static func pays(available: Bool, chosen: Bool) -> Bool { available && chosen }

    public static func offered(left: Int?) -> Int? {
        guard let left, left > 0 else { return nil }
        return left
    }
}

extension Command where Input == BookingInput, Output == BookingDetail {
    public static var bookingsUsePrepaid: Self { .init("bookings.usePrepaid") }
}
