import Foundation

public enum GridTimeText {
    public static func moment(_ instant: Date, attestedOffset: Int?, timeZoneId: String) -> String {
        let ordinary = VamoFormat.time(instant, timeZone: timeZoneId)
        guard let attestedOffset else { return ordinary }
        return "\(ordinary) \(RepeatedHourLabels.offsetText(seconds: attestedOffset))"
    }

    public static func range(of entry: GridEntry, timeZoneId: String) -> String {
        if !entry.timeText.isEmpty { return entry.timeText }
        let start = moment(entry.start, attestedOffset: entry.startOffset, timeZoneId: timeZoneId)
        let end = moment(entry.end, attestedOffset: entry.endOffset, timeZoneId: timeZoneId)
        return "\(start) – \(end)"
    }

    public static func shortRange(of entry: GridEntry, timeZoneId: String) -> String {
        if !entry.timeText.isEmpty { return shortServer(entry.timeText) }
        let start = moment(entry.start, attestedOffset: entry.startOffset, timeZoneId: timeZoneId)
        let end = moment(entry.end, attestedOffset: entry.endOffset, timeZoneId: timeZoneId)
        guard !start.contains("GMT"), !end.contains("GMT") else { return "\(start) – \(end)" }
        let trim = { (t: String) in t.replacingOccurrences(of: ":00", with: "") }
        let shortStart = trim(start), shortEnd = trim(end)
        guard shortStart.hasSuffix(" AM") || shortStart.hasSuffix(" PM") else { return "\(shortStart)–\(shortEnd)" }
        guard shortStart.suffix(2) == shortEnd.suffix(2) else { return "\(shortStart)–\(shortEnd)" }
        return "\(shortStart.dropLast(3))–\(shortEnd)"
    }

    public static func shortServer(_ text: String) -> String {
        guard !text.contains("GMT") else { return text }
        let trim = text.replacingOccurrences(of: ":00", with: "")
        let sep: String
        if trim.contains(" – ") { sep = " – " } else if trim.contains(" - ") { sep = " - " } else if trim.contains("–") { sep = "–" } else { return text }
        let parts = trim.components(separatedBy: sep)
        guard parts.count == 2 else { return text }
        let left = parts[0].trimmingCharacters(in: .whitespaces), right = parts[1].trimmingCharacters(in: .whitespaces)
        let leftHas = left.hasSuffix(" AM") || left.hasSuffix(" PM")
        let rightHas = right.hasSuffix(" AM") || right.hasSuffix(" PM")
        guard rightHas else { return trim }
        if leftHas {
            guard left.suffix(2) == right.suffix(2) else { return trim }
            return "\(left.dropLast(3))–\(right)"
        }
        return "\(left)–\(right)"
    }

    public static func spoken(of entry: GridEntry, timeZoneId: String) -> String {
        "\(entry.accessibilityLabel), \(range(of: entry, timeZoneId: timeZoneId))"
    }

    public static func slot(_ start: Date, _ end: Date, timeZoneId: String) -> String {
        guard let labels = RepeatedHourLabels(identifier: timeZoneId) else {
            return "\(VamoFormat.time(start, timeZone: timeZoneId)) – \(VamoFormat.time(end, timeZone: timeZoneId))"
        }
        return labels.range(from: start, to: end)
    }
}

public enum GutterLabels {
    public static func labels(for rows: [GridHourRow], timeZoneId: String) -> [Int: String]? {
        guard let zone = RepeatedHourLabels(identifier: timeZoneId) else { return nil }
        var seen: [String: [Date]] = [:]
        var texts: [Int: String] = [:]
        for row in rows {
            let ambiguous = zone.isAmbiguous(row.start)
            if ambiguous { seen[row.label, default: []].append(row.start) }
            texts[row.offsetMinutes] = ambiguous ? zone.label(row.label, at: row.start) : row.label
        }
        let repeatedRows = rows.filter(\.repeatedWallHour).count
        let ambiguousRows = rows.filter { zone.isAmbiguous($0.start) }.count
        guard ambiguousRows == repeatedRows * 2 else { return nil }
        for (_, instants) in seen where instants.count != 2 { return nil }
        return texts
    }
}
