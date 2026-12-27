import Foundation

public enum SharePlaces {
    public static func locationSub(address: String?, session: String?, fallback: String) -> String {
        let parts = [address, session].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        return parts.isEmpty ? fallback : parts.joined(separator: " · ")
    }

    public static func courtSub(address: String?) -> String {
        guard let address = address?.trimmingCharacters(in: .whitespacesAndNewlines), !address.isEmpty else { return "Home court" }
        return "\(address) · Home court"
    }

    public static func freshCourts(_ courts: [Court], locations: [ThreadLocation]) -> [Court] {
        courts.filter { court in
            !locations.contains { loc in
                (court.latitude == loc.lat && court.longitude == loc.lng)
                    || loc.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == court.name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            }
        }
    }

    public static func sendTitle(peerFirst: String) -> String {
        peerFirst.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Send" : "Send to \(peerFirst)"
    }
}
