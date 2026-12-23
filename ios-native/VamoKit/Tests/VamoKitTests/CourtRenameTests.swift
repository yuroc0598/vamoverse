import Foundation
import Testing
@testable import VamoKit

struct CourtRenameTests {
    private static let root: URL = {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        return directory.appendingPathComponent("Vamoverse", isDirectory: true)
    }()

    private static func source(_ name: String) -> String {
        (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func court(name: String) -> Court {
        Court(id: "c1", name: name, address: "123 Main", notes: "note", bookingUrl: "https://x.test", bookingNote: "bn",
              active: true, latitude: nil, longitude: nil, placeId: nil, sortOrder: 1)
    }

    @Test func blankNamesLeaveTheCourtUnchanged() {
        #expect(CourtRename.renameInput(court: Self.court(name: "Old"), name: "") == nil)
        #expect(CourtRename.renameInput(court: Self.court(name: "Old"), name: "   ") == nil)
    }

    @Test func courtEditSendsClearedFieldsAsNull() throws {
        func json(_ input: CourtInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let edit = try json(CourtInput(name: "Center", address: nil, notes: nil, bookingUrl: nil, bookingNote: nil, id: "crt_1", active: true))
        for key in ["address", "notes", "bookingUrl", "bookingNote"] {
            #expect(edit[key] is NSNull, "\(key) is sent as null so the server clears it")
        }
        #expect(edit["courtId"] as? String == "crt_1")
        #expect(edit["active"] as? Bool == true)
        let add = try json(CourtInput(name: "Center", address: nil, notes: nil, bookingUrl: nil, bookingNote: nil))
        #expect(add["courtId"] == nil && add["address"] == nil && add["active"] == nil)
    }

    @Test func renameTrimsAndKeepsEveryOtherField() {
        let input = CourtRename.renameInput(court: Self.court(name: "Old"), name: "  New  ")
        #expect(input?.name == "New")
        #expect(input?.id == "c1")
        #expect(input?.address == "123 Main")
        #expect(input?.notes == "note")
        #expect(input?.bookingUrl == "https://x.test")
        #expect(input?.bookingNote == "bn")
        #expect(input?.active == true)
    }

    @Test(.enabled(if: !CourtRenameTests.source("MyPageEditScreen.swift").isEmpty)) func editPageCourtEditOpensTheRenameSheet() {
        let edit = Self.source("MyPageEditScreen.swift")
        #expect(edit.contains("onEdit: { renameCourt = court },"))
        #expect(edit.contains(".sheet(item: $renameCourt) { court in"))
        #expect(edit.contains("RenameCourtSheet(court: court)"))
        #expect(edit.contains("FormField(\"Court\", text: $name, prompt: \"Court or park\", identifier: \"mypageEdit.courtName\")"))
        #expect(edit.contains(".navigationTitle(CoachingChrome.renameTitle)"))
        #expect(edit.contains("CourtRename.renameInput(court: court, name: name)"))
        #expect(edit.contains(".accessibilityIdentifier(\"mypageEdit.courtRename.save\")"))
        #expect(!edit.contains("onEdit: { navigator.open(.calendarCourts, isProvider: true) },"))
    }
}
