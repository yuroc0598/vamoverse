import Foundation

public enum CoachCalendarChrome {
    public static let plusFill = EmeraldPearl.white
    public static let plusGlyph = CalendarPaletteSpec.accent
    public static let plusRadius = 8.0
    public static let target = 44.0
    public static let teachFill = CalendarPaletteSpec.agendaFills[0]
    public static let teachInk = CalendarPaletteSpec.agendaInks[0]
    public static let headerLine = CalendarPaletteSpec.line

    public static func hidesNavigationBar(tabRoot: Bool, assistantEnabled: Bool) -> Bool { tabRoot && !assistantEnabled }

    public static let moreLabel = "More"
    public static let courtsLabel = "Courts"
    public static let courtsTitle = "Courts"
    public static let courtsUnavailable = "Courts aren’t available here."
    public static let gapLabel = "Time between lessons"
    public static let gapTitle = "Time between lessons"
    public static let gapUnavailable = "Time between lessons isn’t available here."

    public static func showsMore(isProvider: Bool?, confirmed: Bool) -> Bool { confirmed && isProvider == true }
}
