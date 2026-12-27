import Foundation

public enum PayHowMethodChange: Sendable, Equatable {
    case venmo(String?)
    case zelle(String?)
    case cash(Bool)
}

public struct PayHowMethodInput: Encodable, Sendable, Equatable {
    public let change: PayHowMethodChange

    public init(_ change: PayHowMethodChange) {
        self.change = change
    }

    public static func untouchedSave(venmoOn: Bool, venmo: String?, zelleOn: Bool, zelle: String?, cashOn: Bool) -> PayHowMethodChange? {
        if cashOn { return .cash(true) }
        if venmoOn, let venmo { return .venmo(venmo) }
        if zelleOn, let zelle { return .zelle(zelle) }
        return nil
    }

    public static func hasPayableWay(venmoOn: Bool, zelleOn: Bool, cardOn: Bool, cashOn: Bool, chargesEnabled: Bool) -> Bool {
        venmoOn || zelleOn || cashOn || (cardOn && chargesEnabled)
    }

    public static func nextSaves(venmoOn: Bool, venmo: String?, zelleOn: Bool, zelle: String?, cashOn: Bool, cashInitial: Bool, payHow: PayHow) -> [PayHowMethodChange] {
        var saves: [PayHowMethodChange] = []
        if venmoOn != (payHow.venmoHandle != nil) || (venmoOn && venmo != payHow.venmoHandle) {
            saves.append(.venmo(venmoOn ? venmo : nil))
        }
        if zelleOn != (payHow.zelleContact != nil) || (zelleOn && zelle != payHow.zelleContact) {
            saves.append(.zelle(zelleOn ? zelle : nil))
        }
        if cashOn != cashInitial {
            saves.append(.cash(cashOn))
        }
        if saves.isEmpty, let marker = untouchedSave(venmoOn: venmoOn, venmo: venmo, zelleOn: zelleOn, zelle: zelle, cashOn: cashOn) {
            saves.append(marker)
        }
        return saves
    }

    private enum Keys: String, CodingKey { case venmoHandle, zelleContact, takesCash }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: Keys.self)
        switch change {
        case .venmo(let value): try container.encode(value, forKey: .venmoHandle)
        case .zelle(let value): try container.encode(value, forKey: .zelleContact)
        case .cash(let on): try container.encode(on, forKey: .takesCash)
        }
    }
}

extension Call where Input == PayHowMethodInput, Output == PayHow { public static var updatePayMethods: Self { .init(.updatePayMethods) } }

public enum PayHowMethodEdit {
    public enum Kind: String, Sendable, CaseIterable, Identifiable {
        case venmo, zelle
        public var id: String { rawValue }
    }

    public static func title(_ kind: Kind) -> String {
        switch kind {
        case .venmo: "Edit Venmo"
        case .zelle: "Edit Zelle"
        }
    }

    public static func fieldLabel(_ kind: Kind) -> String {
        switch kind {
        case .venmo: "@handle"
        case .zelle: "Email or phone"
        }
    }

    public static let editButton = "Edit"
    public static let uploadQR = "Upload QR code"
    public static let replaceQR = "Replace QR code"
    public static let removeQR = "Remove QR code"
    public static let save = "Save"
    public static let saved = "Saved"

    private static func trimmed(_ text: String) -> String? {
        let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return value.isEmpty ? nil : value
    }

    public static func normalizedHandle(_ text: String) -> String? {
        trimmed(text).map { $0.hasPrefix("@") ? String($0.dropFirst()) : $0 }.flatMap { $0.isEmpty ? nil : $0 }
    }

    public static func normalizedContact(_ text: String) -> String? {
        trimmed(text)
    }

    public static func initialText(_ kind: Kind, payHow: PayHow) -> String {
        switch kind {
        case .venmo: payHow.venmoHandle.map { "@\($0)" } ?? ""
        case .zelle: payHow.zelleContact ?? ""
        }
    }

    public static func change(_ kind: Kind, text: String) -> PayHowMethodChange {
        switch kind {
        case .venmo: .venmo(normalizedHandle(text))
        case .zelle: .zelle(normalizedContact(text))
        }
    }

    public static func changed(_ kind: Kind, text: String, payHow: PayHow) -> Bool {
        switch kind {
        case .venmo: normalizedHandle(text) != payHow.venmoHandle
        case .zelle: normalizedContact(text) != payHow.zelleContact
        }
    }
}
