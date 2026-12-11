import Foundation

public enum PhotoSourceRow: String, Sendable, Equatable, Hashable {
    case takePhoto
    case cameraUnavailable
    case chooseFromLibrary
    case remove
    case cancel
}

public enum PhotoSourceRows {
    public static func rows(hasPhoto: Bool, cameraAvailable: Bool) -> [PhotoSourceRow] {
        var rows: [PhotoSourceRow] = [cameraAvailable ? .takePhoto : .cameraUnavailable, .chooseFromLibrary]
        if hasPhoto { rows.append(.remove) }
        rows.append(.cancel)
        return rows
    }
}
