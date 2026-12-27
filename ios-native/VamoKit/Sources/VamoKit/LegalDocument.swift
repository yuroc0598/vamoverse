import Foundation

/// One Terms or Privacy document shown from the Terms & privacy hub. The URL and title come from
/// `MeLayout.legalURLs`; this type only decides whether the in-app browser sheet may present it.
public struct LegalDocument: Identifiable, Hashable, Sendable {
    public let title: String
    public let url: URL
    public var id: URL { url }

    public init(title: String, url: URL) {
        self.title = title
        self.url = url
    }

    /// SFSafariViewController only loads http and https. Anything else is never handed to the system browser either.
    public var opensInSheet: Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return (scheme == "http" || scheme == "https") && url.host?.isEmpty == false
    }

    public var displayTitle: String {
        switch title {
        case "Terms": return "Terms of Service"
        case "Privacy": return "Privacy Policy"
        default: return title
        }
    }

    public static func documents(base: URL) -> [LegalDocument] {
        MeLayout.legalURLs(base: base).map { LegalDocument(title: $0.title, url: $0.url) }
    }
}
