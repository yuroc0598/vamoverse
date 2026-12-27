import Foundation

public enum PrepaidLesson {
    public static let tag = "Prepaid"

    public static func optionLabel(left: Int) -> String { "Use a prepaid lesson (\(left) left)" }

    public static func windowSpan(windowHours: Int) -> String {
        windowHours == 168 ? "7 days" : "\(windowHours) hours"
    }

    public static func cancelSentence(windowHours: Int) -> String {
        if windowHours == 0 { return "Free to cancel until it starts. Cancel by then and you get the prepaid lesson back." }
        return "Free to cancel until \(windowSpan(windowHours: windowHours)) before. Cancel by then and you get the prepaid lesson back. If you cancel later, it’s used up."
    }

    public static func lateSentence(windowHours: Int) -> String {
        "It’s less than \(windowSpan(windowHours: windowHours)) away, so it can’t be cancelled for free. It uses one prepaid lesson now. If you cancel, it isn’t given back."
    }

    public static func available(credits: Int, playerCount: Int, full: Bool, eligible: Bool) -> Bool {
        credits > 0 && playerCount == 1 && !full && eligible
    }

    public static func pays(available: Bool, chosen: Bool) -> Bool { available && chosen }

    public static func offered(left: Int?) -> Int? {
        guard let left, left > 0 else { return nil }
        return left
    }
}

extension Call where Input == BookingInput, Output == BookingDetail { public static var usePrepaidLesson: Self { .init(.usePrepaidLesson) } }
