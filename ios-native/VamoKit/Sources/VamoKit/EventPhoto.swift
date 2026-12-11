import Foundation

public struct EventPhoto: Decodable, Sendable, Equatable, Identifiable {
    public let id: String
    public let imageUrl: String?
    public let caption: String?

    public init(id: String, imageUrl: String? = nil, caption: String? = nil) {
        self.id = id
        self.imageUrl = imageUrl
        self.caption = caption
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = (try? c.decode(String.self, forKey: .id)) ?? UUID().uuidString
        imageUrl = try? c.decode(String.self, forKey: .imageUrl)
        caption = try? c.decode(String.self, forKey: .caption)
    }

    private enum CodingKeys: String, CodingKey {
        case id, imageUrl, caption
    }
}
