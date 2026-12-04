import Foundation
import Testing
@testable import VamoKit

struct SignOutProofTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let server = "https://vamoverse.app/"
    private let proofA = "sop_" + String(repeating: "a", count: 32) + "-" + String(repeating: "1", count: 64)
    private let proofB = "sop_" + String(repeating: "b", count: 32) + "-" + String(repeating: "2", count: 64)

    private func grant(_ proof: String, in seconds: TimeInterval = 86_400, server: String? = nil) -> SignOutGrant {
        SignOutGrant(proof: proof, expiresAt: now.addingTimeInterval(seconds), server: server ?? self.server)
    }

    private func keys<T: Encodable>(_ value: T) throws -> Set<String> {
        let data = try VamoJSON.encoder().encode(value)
        return Set(try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any]).keys)
    }

    @Test func theCommandNamesAreTheServersOnes() {
        #expect(Command<AuthSignOutProofInput, SignOutProofReply>.authSignOutProof.name == "auth.signOutProof")
        #expect(Command<SignOutWithProofInput, Ignored>.authSignOutWithProof.name == "auth.signOutWithProof")
        #expect(Command<RegisterDeviceInput, DeviceRegistered>.devicesRegister.name == "devices.register")
    }

    @Test func theRetryRequestCarriesTheProofAndNothingElse() throws {
        let sent = try keys(SignOutWithProofInput(proof: proofA))
        #expect(sent == ["proof"])
    }

    @Test func theMintRequestCarriesOnlyAnOptionalDeviceToken() throws {
        let device = String(repeating: "ab", count: 32)
        let withDevice = try keys(AuthSignOutProofInput(deviceToken: device))
        let without = try keys(AuthSignOutProofInput(deviceToken: nil))
        let blank = try keys(AuthSignOutProofInput(deviceToken: ""))
        #expect(withDevice == ["deviceToken"])
        #expect(without.isEmpty)
        #expect(blank.isEmpty)
    }

    @Test func theServersRepliesDecodeWithAndWithoutAProof() throws {
        let body = "{\"registered\":true,\"signOutProof\":{\"proof\":\"\(proofA)\",\"expiresAt\":\"2027-01-05T10:20:30.123Z\"}}"
        let withProof = try VamoJSON.decoder().decode(DeviceRegistered.self, from: Data(body.utf8))
        #expect(withProof.signOutProof?.proof == proofA)
        #expect(withProof.signOutProof?.expiresAt == VamoJSON.parseDate("2027-01-05T10:20:30.123Z"))
        let none = try VamoJSON.decoder().decode(DeviceRegistered.self, from: Data("{\"registered\":true}".utf8))
        let null = try VamoJSON.decoder().decode(DeviceRegistered.self, from: Data("{\"registered\":true,\"signOutProof\":null}".utf8))
        let minted = try VamoJSON.decoder().decode(SignOutProofReply.self, from: Data("{\"signOutProof\":{\"proof\":\"\(proofB)\",\"expiresAt\":\"2027-01-05T10:20:30Z\"}}".utf8))
        #expect(none.signOutProof == nil)
        #expect(null.signOutProof == nil)
        #expect(minted.signOutProof?.proof == proofB)
    }

    @Test func aSessionKeepsOneCurrentProofAndRetiringMovesItToPending() {
        var ledger = SignOutLedger()
        ledger.adopt(grant(proofA))
        ledger.adopt(grant(proofB))
        #expect(ledger.current?.proof == proofB)
        let retired = ledger.retire(now: now)
        #expect(retired?.proof == proofB)
        #expect(ledger.current == nil)
        #expect(ledger.pending.map(\.proof) == [proofB])
    }

    @Test func retiringTwiceOrWithNothingCurrentAddsNothing() {
        var ledger = SignOutLedger()
        #expect(ledger.retire(now: now) == nil)
        ledger.adopt(grant(proofA))
        ledger.retire(now: now)
        ledger.adopt(grant(proofA))
        ledger.retire(now: now)
        #expect(ledger.pending.count == 1)
    }

    @Test func anExpiredProofIsNeverKeptOrRetried() {
        var ledger = SignOutLedger()
        ledger.adopt(grant(proofA, in: -1))
        #expect(ledger.retire(now: now)?.proof == proofA)
        #expect(ledger.pending.isEmpty)
        ledger = SignOutLedger(current: nil, pending: [grant(proofA, in: 10), grant(proofB, in: 100)])
        #expect(ledger.due(now: now.addingTimeInterval(50), server: server).map(\.proof) == [proofB])
        ledger.prune(now: now.addingTimeInterval(50))
        #expect(ledger.pending.map(\.proof) == [proofB])
    }

    @Test func retentionIsBoundedToTheNewestFive() {
        var ledger = SignOutLedger()
        for i in 0..<9 {
            ledger.adopt(grant("p\(i)"))
            ledger.retire(now: now)
        }
        #expect(ledger.pending.map(\.proof) == ["p4", "p5", "p6", "p7", "p8"])
    }

    @Test func onlyProofsForThisServerAreSent() {
        let ledger = SignOutLedger(current: nil, pending: [grant(proofA), grant(proofB, server: "http://127.0.0.1:3000/")])
        #expect(ledger.due(now: now, server: server).map(\.proof) == [proofA])
        #expect(ledger.due(now: now, server: "http://127.0.0.1:3000/").map(\.proof) == [proofB])
    }

    @Test func settlingRemovesJustThatProofAndNeverTouchesTheOthers() {
        var ledger = SignOutLedger(current: grant(proofB), pending: [grant(proofA), grant("p3")])
        ledger.settle(proofA)
        #expect(ledger.pending.map(\.proof) == ["p3"])
        #expect(ledger.current?.proof == proofB)
        ledger.settle("unknown")
        #expect(ledger.pending.count == 1)
    }

    @Test func theLedgerRoundTripsAndHoldsNoSessionCredential() throws {
        let ledger = SignOutLedger(current: grant(proofB), pending: [grant(proofA)])
        let data = try VamoJSON.encoder().encode(ledger)
        let back = try VamoJSON.decoder().decode(SignOutLedger.self, from: data)
        #expect(back.current?.proof == ledger.current?.proof)
        #expect(back.pending.map(\.proof) == ledger.pending.map(\.proof))
        #expect(back.pending.first?.server == server)
        let text = String(decoding: data, as: UTF8.self)
        let ledgerKeys = try keys(ledger)
        let grantKeys = try keys(grant(proofA))
        #expect(ledgerKeys == ["current", "pending"])
        #expect(grantKeys == ["proof", "expiresAt", "server"])
        for word in ["refreshToken", "accessToken", "\"token\"", "deviceToken"] { #expect(!text.contains(word)) }
    }

    @Test func aServerAnswerDecidesWhetherToKeepTrying() {
        func status(_ code: Int, reason: String? = nil) -> SignOutDisposition {
            SignOutProofPolicy.disposition(APIError(code: "x", message: "m", status: code, details: reason.map { JSONValue.object(["reason": JSONValue.string($0)]) }))
        }
        #expect(SignOutProofPolicy.disposition(nil) == .done)
        #expect(status(200) == .done)
        #expect(status(400, reason: "invalid_sign_out_proof") == .drop)
        #expect(status(401) == .drop)
        #expect(status(404) == .drop)
        #expect(status(408) == .retry)
        #expect(status(429) == .retry)
        #expect(status(500) == .retry)
        #expect(status(503) == .retry)
        #expect(status(0) == .retry)
        #expect(SignOutProofPolicy.disposition(APIError(code: "network", message: "offline", status: 0)) == .retry)
    }

    @Test(.enabled(if: AppIconBadgeTests.appSources != nil)) func theAppRetriesWithoutAnySessionAndWithoutTouchingTheSignInState() {
        let store = Self.source("SessionStore.swift")
        let keychain = Self.source("SignOutProofStore.swift")
        let flush = Self.section(of: store, from: "    func flushSignOutProofs() async {", to: "    private static let signOutBadgeSeconds")
        let signOut = Self.section(of: store, from: "    func signOut() {", to: "    func passwordSaved() async {")
        let remember = Self.section(of: store, from: "    private func rememberSignOutProof(", to: "    private func mintSignOutProof() async {")
        #expect(!flush.isEmpty && !signOut.isEmpty && !remember.isEmpty && !keychain.isEmpty)
        #expect(flush.contains("APIClient(baseURL: baseURL, token: { nil }).run(.authSignOutWithProof, SignOutWithProofInput(proof: grant.proof))"))
        for forbidden in ["phase", "signInGeneration", "confirmedGeneration", "setIconBadge", "tokens.", "authRefresh", "readRefreshToken", "refresher", "account"] {
            #expect(!flush.contains(forbidden), "flush must not touch \(forbidden)")
        }
        #expect(flush.contains("if SignOutProofPolicy.disposition(failure) != .retry { proofs.update { $0.settle(grant.proof) } }"))
        #expect(remember.contains("generation == signInGeneration, account != nil"))
        #expect(!keychain.contains("readRefreshToken") && !keychain.contains("TokenStore") && keychain.contains("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly") && keychain.contains("com.vamoverse.signout-proof"))
        let retireAt = signOut.range(of: "proofStore.update { $0.retire(now: Date()) }")?.lowerBound
        let clearAt = signOut.range(of: "tokens.clear()")?.lowerBound
        var retiredBeforeTheLocalClear = false
        if let retireAt, let clearAt { retiredBeforeTheLocalClear = retireAt < clearAt }
        #expect(retiredBeforeTheLocalClear)
        #expect(signOut.contains("phase = .signedOut") && !signOut.contains("flushSignOutProofs") && signOut.contains("SignOutDelivery.run("))
        #expect(store.contains("Task { await flushSignOutProofs() }"))
    }

    private actor Sent {
        var proofs: [String] = []
        var sessionOnly = 0
        func sentProof(_ proof: String) { proofs.append(proof) }
        func sentSessionOnly() { sessionOnly += 1 }
    }

    private func deliver(proof: String?, answer: APIError?) async -> (finished: Bool, proofs: [String], sessionOnly: Int) {
        let sent = Sent()
        let finished = await SignOutDelivery.run(
            proof: proof,
            sendProof: { await sent.sentProof($0); return answer },
            sendSessionOnly: { await sent.sentSessionOnly() })
        return (finished, await sent.proofs, await sent.sessionOnly)
    }

    @Test func aDeliveredProofIsTheOnlyRequestAndSettlesIt() async {
        let result = await deliver(proof: proofA, answer: nil)
        #expect(result.finished)
        #expect(result.proofs == [proofA])
        #expect(result.sessionOnly == 0)
    }

    @Test func anOfflineOrFailingProofIsKeptForTheRetryAndNeverFallsBackToTheOldCredential() async {
        for answer in [APIError(code: "network", message: "offline", status: 0), APIError(code: "internal", message: "x", status: 503)] {
            let result = await deliver(proof: proofA, answer: answer)
            #expect(!result.finished)
            #expect(result.proofs == [proofA])
            #expect(result.sessionOnly == 0)
        }
    }

    @Test func aProofTheServerRefusesForGoodIsDroppedAndTheSessionIsStillRevokedWithoutADevice() async {
        let result = await deliver(proof: proofA, answer: APIError(code: "bad_request", message: "no", status: 400))
        #expect(result.finished)
        #expect(result.proofs == [proofA])
        #expect(result.sessionOnly == 1)
    }

    @Test func withNoProofTheBestEffortRevokeIsSessionOnlyAndNothingIsKept() async {
        let result = await deliver(proof: nil, answer: nil)
        #expect(!result.finished)
        #expect(result.proofs.isEmpty)
        #expect(result.sessionOnly == 1)
    }

    @Test(.enabled(if: AppIconBadgeTests.appSources != nil)) func registrationsAndProofMintsRunOneAtATimeInTheOrderTheyWereAskedSoAnOlderAnswerCannotReplaceANewerProof() {
        let store = Self.source("SessionStore.swift")
        let entry = Self.section(of: store, from: "    private func registerPendingDevice() async {", to: "    private func registerAndRememberProof() async {")
        let body = Self.section(of: store, from: "    private func registerAndRememberProof() async {", to: "    private func rememberSignOutProof(")
        let mint = Self.section(of: store, from: "    private func mintSignOutProof() async {", to: "    func flushSignOutProofs() async {")
        #expect(!entry.isEmpty && !body.isEmpty && !mint.isEmpty)
        #expect(entry.contains("let previous = proofChain") && entry.contains("await previous?.value") && entry.contains("proofChain = work") && entry.contains("await work.value"))
        #expect(!entry.contains(".devicesRegister") && !entry.contains(".authSignOutProof"))
        #expect(Self.count(of: ".devicesRegister", in: store) == 1 && Self.count(of: ".authSignOutProof", in: store) == 1)
        #expect(Self.count(of: "mintSignOutProof()", in: store) == 3)
        #expect(Self.count(of: "registerPendingDevice()", in: store) >= 3)
        #expect(body.contains("let generation = signInGeneration") && body.contains("rememberSignOutProof(registered.signOutProof, generation: generation)"))
        #expect(mint.contains("let generation = signInGeneration") && mint.contains("rememberSignOutProof(reply.signOutProof, generation: generation)"))
    }

    private static func count(of needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    private static func source(_ name: String) -> String {
        guard let root = AppIconBadgeTests.appSources else { return "" }
        return (try? String(contentsOf: root.appendingPathComponent(name), encoding: .utf8)) ?? ""
    }

    private static func section(of text: String, from start: String, to end: String) -> String {
        guard let from = text.range(of: start), let to = text.range(of: end, range: from.upperBound..<text.endIndex) else { return "" }
        return String(text[from.lowerBound..<to.lowerBound])
    }
}
