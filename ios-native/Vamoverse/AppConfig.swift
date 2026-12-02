import Foundation

enum AppConfig {
    static var baseURL: URL {
        #if DEBUG
        if let override = UserDefaults.standard.string(forKey: "VamoBaseURL"), let url = URL(string: override) { return url }
        #endif
        if let configured = Bundle.main.object(forInfoDictionaryKey: "VamoBaseURL") as? String, let url = URL(string: configured) { return url }
        return URL(string: "https://vamoverse.app")!
    }

    static var usesDevSignIn: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    static var apnsEnvironment: String {
        #if DEBUG
        "sandbox"
        #else
        "production"
        #endif
    }

    static var devKey: String? {
        #if DEBUG
        (Bundle.main.object(forInfoDictionaryKey: "VamoDevKey") as? String).flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }

    static var resetSessionOnLaunch: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "VamoResetSession")
        #else
        false
        #endif
    }

    static var openLinkOnLaunch: String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: "VamoOpenLink").flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }

    static var openURLOnLaunch: URL? {
        #if DEBUG
        UserDefaults.standard.string(forKey: "VamoOpenURL").flatMap(URL.init(string:))
        #else
        nil
        #endif
    }

    static var openAssistantOnLaunch: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "VamoOpenAssistant")
        #else
        false
        #endif
    }

    static var devAutoVerify: Bool? {
        #if DEBUG
        UserDefaults.standard.object(forKey: "VamoDevVerify") == nil ? nil : UserDefaults.standard.bool(forKey: "VamoDevVerify")
        #else
        nil
        #endif
    }

    static var signInAsOnLaunch: String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: "VamoSignInAs").flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }

    static var devTokenSeconds: Int? {
        #if DEBUG
        let seconds = UserDefaults.standard.integer(forKey: "VamoTokenTTL")
        return seconds > 0 ? seconds : nil
        #else
        nil
        #endif
    }

    static var seedTokenOnLaunch: String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: "VamoSeedToken").flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }
}

enum Features {
    static let assistant = false
    static let draws = false
    static let proPlan = false
    static let coHosts = false
    static let courtHours = false
}
