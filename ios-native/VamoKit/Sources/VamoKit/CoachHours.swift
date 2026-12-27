import Foundation

public struct CoachHourBlock: Encodable, Sendable, Equatable {
    public let weekday: Int
    public let startTime: String
    public let endTime: String
    public let courtId: String?

    public init(weekday: Int, startTime: String, endTime: String, courtId: String? = nil) {
        self.weekday = weekday; self.startTime = startTime; self.endTime = endTime; self.courtId = courtId
    }

    private enum Keys: String, CodingKey { case weekday, startTime, endTime, courtId }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(weekday, forKey: .weekday)
        try c.encode(startTime, forKey: .startTime)
        try c.encode(endTime, forKey: .endTime)
        try c.encodeIfPresent(courtId, forKey: .courtId)
    }
}

public struct SetHoursInput: Encodable, Sendable, Equatable {
    public let hours: [CoachHourBlock]
    public let gapMinutes: Int?

    public init(hours: [CoachHourBlock], gapMinutes: Int? = nil) {
        self.hours = hours; self.gapMinutes = gapMinutes
    }

    private enum Keys: String, CodingKey { case hours, gapMinutes }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(hours, forKey: .hours)
        try c.encodeIfPresent(gapMinutes, forKey: .gapMinutes)
    }
}

public struct CoachHoursState: Decodable, Sendable, Equatable {
    public struct SavedHour: Decodable, Sendable, Equatable {
        public let weekday: Int
        public let startTime: String
        public let endTime: String
        public let courtId: String?
    }
    public let timezone: String
    public let gapMinutes: Int
    public let hours: [SavedHour]
}

extension Call where Input == NoInput, Output == CoachHoursState { public static var getHours: Self { .init(.getHours) } }
extension Call where Input == SetHoursInput, Output == CoachHoursState { public static var setHours: Self { .init(.setHours) } }
