import Foundation
import Testing
@testable import VamoKit

struct DeleteAccountTests {
    @Test func blockersDecodeFromTheRecordedSample() throws {
        let json = #"{"canDelete":false,"children":["Noah Kim"],"toCancel":[{"detail":"Leo","id":"bkg_1","path":"/sessions/detail?side=play&session=ses_1&booking=bkg_1","title":"Wed, Dec 2 · Private lesson"}],"toSettle":[{"detail":"$60 due","id":"bkg_2","path":"/money","title":"Alex · Leo’s private lesson"}]}"#
        let decoded = try VamoJSON.decoder().decode(DeleteBlockers.self, from: Data(json.utf8))
        #expect(!decoded.canDelete && decoded.children == ["Noah Kim"])
        #expect(decoded.toCancel.count == 1 && decoded.toCancel[0].title == "Wed, Dec 2 · Private lesson")
        #expect(decoded.toSettle.count == 1 && decoded.toSettle[0].detail == "$60 due")
        #expect(AppLink.parse(decoded.toCancel[0].path) == .booking(id: "bkg_1", token: nil))
        #expect(AppLink.parse(decoded.toSettle[0].path) == .money(month: nil))
    }

    @Test func deleteSendsTheProofOnlyWhenItHasOne() throws {
        func fields(_ input: DeleteAccountInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let bare = try fields(DeleteAccountInput(confirm: "DELETE"))
        #expect(bare["confirm"] as? String == "DELETE" && bare["proof"] == nil)
        let proven = try fields(DeleteAccountInput(confirm: "DELETE", proof: "dpw_x"))
        #expect(proven["proof"] as? String == "dpw_x")
    }

    @Test func deleteCallsHitTheBlockerCodeAndVerifyOperations() {
        #expect(Call<NoInput, DeleteBlockers>.listDeleteBlockers.operation.path == "/v1/me/account/delete/blockers")
        #expect(Call<NoInput, PasswordCodeSent>.sendDeleteCode.operation.path == "/v1/me/account/delete/codes")
        #expect(Call<PasswordCodeVerifyInput, PasswordProof>.verifyDeleteCode.operation.path == "/v1/me/account/delete/codes/verify")
    }

    @Test func groupedLessonRowsHideThePlayerCountButKeepNamesAndMoney() {
        #expect(deleteRowHidesDetail("2 players") && deleteRowHidesDetail("1 player"))
        #expect(!deleteRowHidesDetail("Leo") && !deleteRowHidesDetail("$60 due") && !deleteRowHidesDetail("$35 reported · waiting for Alex"))
        #expect(deleteRowHidesDetail(""))
    }

    @Test func theStaleDeleteSentenceCountsTheFreshBlockers() {
        #expect(deleteStaleSentence(cancel: 1, settle: 1) == "Something new is open: 1 booking and 1 payment. Nothing was deleted.")
        #expect(deleteStaleSentence(cancel: 2, settle: 0) == "Something new is open: 2 bookings. Nothing was deleted.")
        #expect(deleteStaleSentence(cancel: 0, settle: 1) == "Something new is open: 1 payment. Nothing was deleted.")
        #expect(deleteStaleSentence(cancel: 0, settle: 0) == "Nothing new is open anymore. Nothing was deleted.")
    }
}
