import Foundation
import Testing
@testable import VamoKit

struct ShareInvitesTests {
    @Test func sentReplyDecodesCount() throws {
        let sent = try VamoJSON.decoder().decode(ShareTextInviteSent.self, from: Data(#"{"shareTextId":"sti_1","phoneText":"(415) 555-0100","texted":1}"#.utf8))
        #expect(sent == ShareTextInviteSent(shareTextId: "sti_1", phoneText: "(415) 555-0100", texted: 1))
        let input = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(ShareTextInviteInput(phone: "+14155550100"))) as? [String: Any] ?? [:]
        #expect(input["phone"] as? String == "+14155550100")
    }

    @Test func inviteListDecodesSentAndNotSent() throws {
        let body = #"{"invites":[{"id":"sti_1","phone":"+14155550100","phoneText":"(415) 555-0100","sentAt":"2026-12-20T10:00:00.000Z","status":"sent"},{"id":"ci_9","phone":"+14155550101","phoneText":"(415) 555-0101","sentAt":null,"status":"notSent"}]}"#
        let list = try VamoJSON.decoder().decode(ShareTextInviteList.self, from: Data(body.utf8))
        #expect(list.invites.count == 2)
        let missingText = try VamoJSON.decoder().decode(ShareTextInviteList.self, from: Data(#"{"invites":[{"id":"sti_3","phone":"+14155550103","phoneText":null,"sentAt":null,"status":"notSent"}]}"#.utf8))
        #expect(missingText.invites.count == 1 && missingText.invites[0].phoneText == nil)
        #expect(list.invites[0].wasSent && !list.invites[0].needsSending && list.invites[0].sentAt != nil)
        #expect(!list.invites[1].wasSent && list.invites[1].needsSending && list.invites[1].sentAt == nil)
        #expect(ShareTextText.notSentYet == "Not sent yet")
    }

    @Test func unknownStatusBreaksNeitherRowNorList() throws {
        let row = try VamoJSON.decoder().decode(ShareTextInvite.self, from: Data(#"{"id":"sti_2","phone":"+14155550102","phoneText":"(415) 555-0102","sentAt":null,"status":"queued"}"#.utf8))
        #expect(!row.wasSent && row.needsSending && row.status == "queued")
    }

    @Test func resendCountsAndRemoveAccepts204() throws {
        let again = try VamoJSON.decoder().decode(ShareTextResent.self, from: Data(#"{"texted":2}"#.utf8))
        #expect(again.texted == 2)
        let idInput = try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(ShareTextInviteIdInput(inviteId: "sti_1"))) as? [String: Any] ?? [:]
        #expect(idInput["inviteId"] as? String == "sti_1")
        let removed: Ignored = try APIClient.decode(Data(), status: 204, label: "removeShareTextInvite")
        let removedAgain: Ignored = try APIClient.decode(Data(), status: 204, label: "removeShareTextInvite")
        #expect(removed == removedAgain)
    }

    @Test func phoneNumbersNormalizeToTenDigits() {
        #expect(ShareTextPhone.normalized("(415) 555-0100") == "4155550100")
        #expect(ShareTextPhone.normalized("+1 415-555-0100") == "4155550100")
        #expect(ShareTextPhone.normalized("14155550100") == "4155550100")
        #expect(ShareTextPhone.normalized("415555010") == nil && ShareTextPhone.normalized("call me") == nil)
    }

    @Test func sendFailureStaysOnThePage() {
        let badNumber = APIError(code: "invalid_input", message: "Bad phone.", status: 422, details: .string("x"))
        #expect(!ShareTextText.isFieldError(badNumber) && ShareTextText.message(badNumber) == ShareTextText.sendFailed)
        let reasoned = APIError(code: "invalid_input", message: "Bad phone.", status: 422, details: .object(["reason": .string("invalid_phone")]))
        #expect(ShareTextText.isFieldError(reasoned) && ShareTextText.message(reasoned) == ShareTextText.invalidPhone)
        let coded = APIError(code: "invalid_phone", message: "Bad phone.", status: 422)
        #expect(ShareTextText.isFieldError(coded))
        let fielded = APIError(code: "bad_request", message: "phone: bad.", status: 400, details: .object(["field": .string("phone")]))
        #expect(ShareTextText.isFieldError(fielded))
    }

    @Test func sendRefusalsShowTheServerSentence() {
        let joined = APIError(code: "conflict", message: "This number already joined Vamoverse.", status: 409, details: .object(["reason": .string("already_joined")]))
        #expect(ShareTextText.message(joined) == "This number already joined Vamoverse.")
        let texted = APIError(code: "conflict", message: "You already texted this number. Use Resend to text it again.", status: 409)
        #expect(ShareTextText.message(texted) == "You already texted this number. Use Resend to text it again.")
        let blocked = APIError(code: "forbidden", message: "That number can’t be texted.", status: 403)
        #expect(ShareTextText.message(blocked) == "That number can’t be texted.")
        let silent = APIError(code: "conflict", message: "  ", status: 409)
        #expect(ShareTextText.message(silent) == ShareTextText.sendFailed)
        let down = APIError(code: "server_error", message: "Broken.", status: 500)
        #expect(ShareTextText.message(down) == ShareTextText.sendFailed)
    }
}
