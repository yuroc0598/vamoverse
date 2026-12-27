import Foundation
import Testing
@testable import VamoKit

struct CertificationEditTests {
    @Test func certificationEditSendsClearedFieldsAsNull() throws {
        func json(_ input: CertificationInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let edit = try json(CertificationInput(id: "cer_1", name: "USPTA", level: nil, yearEarned: 2019, expiresOn: nil, proofUrl: nil))
        for key in ["level", "expiresOn", "proofUrl"] {
            #expect(edit[key] is NSNull, "\(key) is sent as null so the server clears it")
        }
        #expect(edit["certificationId"] as? String == "cer_1")
        #expect(edit["yearEarned"] as? Int == 2019)
        let add = try json(CertificationInput(id: nil, name: "USPTA", level: nil, yearEarned: 2019, expiresOn: nil, proofUrl: nil))
        #expect(add["certificationId"] == nil && add["level"] == nil)
        #expect(add["yearEarned"] as? Int == 2019)
    }

    @Test func certificationWithoutAYearSendsNullOnEditAndOmitsOnAdd() throws {
        func json(_ input: CertificationInput) throws -> [String: Any] {
            try JSONSerialization.jsonObject(with: VamoJSON.encoder().encode(input)) as! [String: Any]
        }
        let edit = try json(CertificationInput(id: "cer_1", name: "USPTA", level: nil, yearEarned: nil, expiresOn: nil, proofUrl: nil))
        #expect(edit["yearEarned"] is NSNull, "clearing the year sends null")
        let add = try json(CertificationInput(id: nil, name: "USPTA", level: nil, yearEarned: nil, expiresOn: nil, proofUrl: nil))
        #expect(add["yearEarned"] == nil, "a new credential without a year omits it")
    }
}
