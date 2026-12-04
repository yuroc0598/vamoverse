import Foundation

public struct Labels: Sendable {
    public struct Tagged: Decodable, Sendable, Equatable {
        public let label: String
        public let variant: String
    }

    public struct TimeZoneOption: Decodable, Sendable, Equatable {
        public let value: String
        public let label: String
    }

    private struct Raw: Decodable {
        let offeringKind: [String: String]
        let offeringKindSelectable: [String: String]
        let offeringRate: [String: String]
        let paymentPurpose: [String: String]
        let weekday: [String]
        let bookingStatus: [String: String]
        let rosterStatus: [String: Tagged]
        let rosterPayment: [String: String]
        let timeZones: [TimeZoneOption]
        let certificationNames: [String]
        let certificationCopy: [String: String]
        let moneyCopy: [String: String]
        let moneyLines: [String: String]
        let paymentReminderCopy: [String: String]
        let errorReasons: [String: String]
        let phoneVerifyCopy: [String: String]
        let tiers: [String: String]
        let ratingSystems: [String: String]
        let ratingSources: [String: String]
        let levelGateCopy: [String: String]
        let eventKind: [String: String]
        let eventStatus: [String: String]
        let hostRole: [String: String]
        let ineligible: [String: String]
        let findCopy: [String: String]
        let photoConsentCopy: [String: String]?
        let calendarCopy: [String: String]?
        let divisionGender: [String: String]?
        let divisionFormat: [String: String]?
        let drawFormat: [String: String]?
        let drawStatus: [String: String]?
        let matchOutcome: [String: String]?
        let matchStatus: [String: String]?
        let drawCopy: [String: String]?
        let feeCopy: [String: String]
        let payHowCopy: [String: String]
        let payMethod: [String: String]
        let cardTiming: [String: String]
        let payCopy: [String: String]
        let sessionCopy: [String: String]?
        let moneyPageCopy: [String: String]?
        let coachLessonCopy: [String: String]?
        let photoCopy: [String: String]?
        let kidCopy: [String: String]?
        let sessionMineCopy: [String: String]?
        let eventCopy: [String: String]
        let offeringNoun: [String: String]
        let eventNoun: [String: String]
        let eventOptionNoun: [String: String]
        let coachCalendarCopy: [String: String]
        let offeringRepeat: [String: String]
        let offeringCopy: [String: String]
        let markPaidCopy: [String: String]?
        let inviteCopy: [String: String]?
        let myCoachesCopy: [String: String]?
        let authCopy: [String: String]?
        let onboardingCopy: [String: String]?
    }

    private let raw: Raw

    public static let shared: Labels = {
        guard let url = resourceURL,
              let data = try? Data(contentsOf: url),
              let labels = try? Labels(json: data) else { fatalError("VamoKit's strings.json is missing or invalid; run npm run api:catalog") }
        return labels
    }()

    static var resourceURL: URL? { Bundle.module.url(forResource: "strings", withExtension: "json") }

    init(json: Data) throws {
        struct File: Decodable { let labels: Raw }
        raw = try JSONDecoder().decode(File.self, from: json).labels
    }

    public func offeringKind(_ key: String) -> String { raw.offeringKind[key] ?? key }
    public var selectableOfferingKinds: [String] { ["private", "group", "hitting"].filter { raw.offeringKindSelectable[$0] != nil } }
    public func offeringKindSelectable(_ key: String) -> String { raw.offeringKindSelectable[key] ?? key }
    public func offeringRate(_ key: String) -> String { raw.offeringRate[key] ?? key }
    public func presentedOfferingKind(_ key: String) -> String { key == "semi_private" ? "group" : key }
    public func offeringNoun(_ key: String?) -> String { key.flatMap { raw.offeringNoun[$0] } ?? raw.offeringNoun["private"] ?? "lesson" }
    public func eventNoun(_ key: String) -> String { raw.eventNoun[key] ?? key }
    public func offeringRepeat(_ key: String) -> String { raw.offeringRepeat[key] ?? key }
    public func markPaidCopy(_ key: String, fallback: String) -> String { raw.markPaidCopy?[key] ?? fallback }
    public func inviteCopy(_ key: String, fallback: String) -> String { raw.inviteCopy?[key] ?? fallback }
    public func myCoaches(_ key: String, _ values: [String: String] = [:], fallback: String) -> String {
        values.reduce(raw.myCoachesCopy?[key] ?? fallback) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func authCopy(_ key: String, _ values: [String: String] = [:], fallback: String) -> String {
        values.reduce(raw.authCopy?[key] ?? fallback) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func onboardingCopy(_ key: String, _ values: [String: String] = [:], fallback: String) -> String {
        values.reduce(raw.onboardingCopy?[key] ?? fallback) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func offeringCopy(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.offeringCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func coachCalendar(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.coachCalendarCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func eventOptionNoun(_ key: String) -> String { raw.eventOptionNoun[key] ?? key }
    public func paymentPurpose(_ key: String) -> String { raw.paymentPurpose[key] ?? key }
    public func bookingStatus(_ key: String) -> String { raw.bookingStatus[key] ?? key }
    public func rosterStatus(_ key: String) -> Tagged { raw.rosterStatus[key] ?? Tagged(label: key, variant: "muted") }
    public func rosterPayment(_ key: String) -> String { raw.rosterPayment[key] ?? "" }

    public func eventCopy(_ key: String, fallback: String) -> String { raw.eventCopy[key] ?? fallback }

    public func event(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.eventCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }

    public func paymentLabel(_ status: String, method: PayMethod?) -> String {
        if status == "paid_external", let method, ["venmo", "zelle", "cash"].contains(method) { return pay("paidWith", ["method": payMethod(method)]) }
        return rosterPayment(status)
    }
    public var weekdays: [String] { raw.weekday }
    public var timeZones: [TimeZoneOption] { raw.timeZones }
    public var certificationNames: [String] { raw.certificationNames }
    public func certificationCopy(_ key: String) -> String { raw.certificationCopy[key] ?? key }
    public func moneyCopy(_ key: String) -> String { raw.moneyCopy[key] ?? key }
    public func moneyLine(_ key: String) -> String { raw.moneyLines[key] ?? key }
    public func paymentReminderCopy(_ key: String) -> String { raw.paymentReminderCopy[key] ?? key }
    public func errorReason(_ key: String) -> String? { raw.errorReasons[key] }
    public func tier(_ key: String) -> String { raw.tiers[key] ?? key }
    public func eventKind(_ key: String) -> String { raw.eventKind[key] ?? key }
    public func eventStatus(_ key: String) -> String { raw.eventStatus[key] ?? key }
    public func hostRole(_ key: String) -> String { raw.hostRole[key] ?? key }
    public func ineligible(_ key: String) -> String? { raw.ineligible[key] }
    public func calendar(_ key: String) -> String { raw.calendarCopy?[key] ?? key }
    public func divisionGender(_ key: String) -> String { raw.divisionGender?[key] ?? key }
    public func divisionFormat(_ key: String) -> String { raw.divisionFormat?[key] ?? key }
    public func drawFormat(_ key: String) -> String { raw.drawFormat?[key] ?? key }
    public func drawStatus(_ key: String) -> String { raw.drawStatus?[key] ?? key }
    public func matchOutcome(_ key: String) -> String { raw.matchOutcome?[key] ?? key }
    public func matchStatus(_ key: String) -> String { raw.matchStatus?[key] ?? key }
    public func draw(_ key: String) -> String { raw.drawCopy?[key] ?? key }
    public func fee(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.feeCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func feeLine(_ cents: Int) -> String { fee("feeLine", ["fee": VamoFormat.money(cents)]) }

    public func payMethod(_ key: String) -> String { raw.payMethod[key] ?? key }
    public func cardTiming(_ key: String) -> String { raw.cardTiming[key] ?? key }
    public func payHow(_ key: String) -> String { raw.payHowCopy[key] ?? key }
    public func payCopy(_ key: String, fallback: String) -> String { raw.payCopy[key] ?? fallback }
    public func pay(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.payCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public func session(_ key: String) -> String { raw.sessionCopy?[key] ?? key }
    public func moneyPage(_ key: String, fallback: String) -> String { raw.moneyPageCopy?[key] ?? fallback }
    public func coachLesson(_ key: String, fallback: String) -> String { raw.coachLessonCopy?[key] ?? fallback }
    public func photoCopy(_ key: String, fallback: String) -> String { raw.photoCopy?[key] ?? fallback }
    public func sessionMineCopy(_ key: String, fallback: String) -> String { raw.sessionMineCopy?[key] ?? fallback }

    public func kidCopy(_ key: String, _ values: [String: String] = [:], fallback: String) -> String {
        values.reduce(raw.kidCopy?[key] ?? fallback) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    public var photoNo: String { raw.photoConsentCopy?["noPhotos"] ?? "No photos" }
    public func find(_ key: String) -> String { raw.findCopy[key] ?? key }
    public func ratingSystem(_ key: String) -> String { raw.ratingSystems[key] ?? key }
    public func ratingSource(_ key: String) -> String { raw.ratingSources[key] ?? key }
    public func levelGate(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.levelGateCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }

    public func phoneVerify(_ key: String, _ values: [String: String] = [:]) -> String {
        values.reduce(raw.phoneVerifyCopy[key] ?? key) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
}
