import Testing
import Foundation
@testable import VamoKit

struct QrPayloadTests {
    private func bytes(_ values: UInt8...) -> Data { Data(values) }

    @Test func pngSniffs() {
        #expect(QrPayload.directType(of: bytes(0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00)) == "image/png")
    }

    @Test func jpegSniffs() {
        #expect(QrPayload.directType(of: bytes(0xFF, 0xD8, 0xFF, 0xE0, 0x00)) == "image/jpeg")
        #expect(QrPayload.directType(of: bytes(0xFF, 0xD8, 0xFF, 0xE1, 0x00)) == "image/jpeg")
    }

    @Test func webpSniffs() {
        #expect(QrPayload.directType(of: bytes(0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03, 0x04, 0x57, 0x45, 0x42, 0x50)) == "image/webp")
    }

    @Test func unknownRefuses() {
        #expect(QrPayload.directType(of: bytes(0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63)) == nil)
        #expect(QrPayload.directType(of: bytes(0x47, 0x49, 0x46, 0x38)) == nil)
        #expect(QrPayload.directType(of: Data()) == nil)
        #expect(QrPayload.directType(of: bytes(0x89, 0x50, 0x4E, 0x47)) == nil)
    }

    @Test func sizeGate() {
        var small = Data(count: QrPayload.directLimit - 9)
        small.replaceSubrange(0..<8, with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        #expect(QrPayload.directType(of: small) == "image/png")
        var big = Data(count: QrPayload.directLimit)
        big.replaceSubrange(0..<8, with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        #expect(QrPayload.directType(of: big) == nil)
    }
}
