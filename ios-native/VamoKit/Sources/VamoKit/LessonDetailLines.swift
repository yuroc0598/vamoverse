import Foundation

public enum LessonDetailLines {
    public static func bindSeparators(_ line: String) -> String {
        line.replacingOccurrences(of: " · ", with: "\u{00A0}· ")
    }
}
