import Foundation
import Testing
@testable import VamoKit

struct ChangeMobileWiringTests {
    private static func source(_ name: String) -> String {
        var directory = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { directory.deleteLastPathComponent() }
        let url = directory.appendingPathComponent("Vamoverse", isDirectory: true).appendingPathComponent(name)
        return (try? String(contentsOf: url, encoding: .utf8)) ?? ""
    }

    private static func count(_ needle: String, in text: String) -> Int { text.components(separatedBy: needle).count - 1 }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("SettingsScreens.swift").isEmpty)) func theProfileMobileRowOpensTheFlowOnlyWhenThereIsANumberAndOtherwiseStaysStatic() {
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("if let phone = details.phone, !phone.isEmpty {\n            Button { openMobile(phone: phone, text: value) } label: {"))
        #expect(settings.contains("staticRow(ChangeMobileCopy.profileRow, shown)"))
        #expect(settings.contains(".accessibilityIdentifier(\"account.phone\")"))
        #expect(settings.contains("guard let viewer = meScope(session), viewer == scope else { return }"))
        #expect(settings.contains("ChangeMobileModel(api: session.api, currentPhone: phone, currentUserId: userId, currentText: text, hasPassword: account.hasPassword ?? true,\n                                   sameViewer: { [weak store] in store.flatMap { meScope($0) } == viewer })"))
        #expect(settings.contains("ChangeMobileEntryScreen(model: mobile, complete: { finishMobile() }, leaveToProfile: { finishMobile() })"))
        #expect(settings.contains("set: { shown in if !shown { closeMobile() } }"))
        #expect(settings.contains("mobile?.engine.depart()"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("SettingsScreens.swift").isEmpty)) func aConfirmedChangeReturnsToTheSameProfileAndReReadsTheAccountAndThePage() {
        let settings = Self.source("SettingsScreens.swift")
        #expect(settings.contains("closeMobile()\n        Task {\n            await session.reload()\n            await reload()\n        }"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theScreensUseTheTypedEngineAndNeverTheSignedOutIntentsOrTimers() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(!screens.contains("authSendIntentCode") && !screens.contains("authVerifyIntentCode") && !screens.contains(".authSendCode") && !screens.contains(".authVerifyCode"))
        #expect(!screens.contains("Task.sleep") && !screens.contains("Timer") && !screens.contains("asyncAfter") && !screens.contains("onAppear { Task"))
        #expect(screens.contains("TimelineView(.periodic(from: .now, by: 1))"))
        #expect(!screens.contains("hasPassword ?") || screens.contains("engine.hasPassword"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func bothScreensHideTheSystemBarSoOnlyTheInlineBackShows() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(Self.count(".toolbar(.hidden, for: .navigationBar)", in: screens) == 2)
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func nothingSendsOrVerifiesWithoutAUserTapAndSignOutIsOnlyTheExplicitSignInAgainButton() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(Self.count("engine.start()", in: screens) == 1 && Self.count("engine.verify()", in: screens) == 1 && Self.count("engine.resend()", in: screens) == 1 && Self.count("engine.checkProfile()", in: screens) == 1)
        for call in ["engine.start()", "engine.verify()", "engine.resend()", "engine.checkProfile()"] {
            #expect(screens.contains("{ Task { await act(await \(call)) } }"), "\(call) runs only from a button action")
        }
        #expect(!screens.contains("session.signOut()") && Self.count("session.settleSignedOut(", in: screens) == 1)
        #expect(screens.contains("Button(ChangeMobileCopy.signInAgain) {\n                        guard engine.viewerIsCurrent else { return }\n                        session.settleSignedOut(notice: ChangeMobileCopy.reauth, phone: engine.currentPhone)\n                    }"))
        #expect(screens.contains("Button(ChangeMobileCopy.checkProfile) {\n                        guard engine.viewerIsCurrent else { return }\n                        leaveToProfile()\n                    }"))
        #expect(screens.contains("case .unauthorized(let error):\n            guard engine.viewerIsCurrent else { return }\n            session.handle(error)"))
        #expect(Self.count("guard engine.viewerIsCurrent else { return }", in: screens) == 6, "both screens re-check the viewer before a toast, navigation, a 401 hand-off, Sign in again and Check Profile")
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theButtonsAreDisabledFromTheEnginesServerDrivenEligibilityAndTheSuccessLineIsTheExistingToast() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(screens.contains(".disabled(!engine.canStart)") && screens.contains(".disabled(!engine.canVerify)") && screens.contains(".disabled(!engine.canResend)") && screens.contains(".disabled(!engine.canEdit)") && screens.contains(".disabled(!engine.canCheck)"))
        #expect(Self.count("toasts.success(ChangeMobileCopy.updated)", in: screens) == 2)
        #expect(screens.contains("Button(engine.startLabel)") && screens.contains("Button(engine.verifyLabel)") && screens.contains("Button(engine.resendLabel)") && screens.contains("Button(ChangeMobileCopy.edit) { engine.edit() }"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func everyVisibleStringComesFromTheApprovedCopyEnum() {
        let screens = Self.source("ChangeMobileScreens.swift")
        for literal in ["\"Send code\"", "\"Verify number\"", "\"Resend code\"", "\"Edit number\"", "\"Check Profile\"", "\"Try again later", "\"Code expired", "\"My mobile number", "\"Verification code\"", "\"New mobile number\"", "\"Current password\"", "\"Change mobile number\"", "\"Verify mobile number\""] {
            #expect(!screens.contains(literal), "\(literal)")
        }
        #expect(screens.contains("ChangeMobileCopy.enter(sent.phoneText ?? formatPhone(sent.phone))") && screens.contains("ChangeMobileCopy.helper") && screens.contains("EPPageHeader(title: ChangeMobileCopy.verifyTitle, back: { dismiss() })"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theCodeFieldIsOneNumericOneTimeCodeInputAndPasswordIsSecureAndNeverPersisted() {        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(screens.contains("keyboard: .numberPad, contentType: .oneTimeCode") && screens.contains("format: ChangeMobileFlow.normalizeCode"))
        #expect(screens.contains("contentType: .password") && screens.contains("secure: true"))
        #expect(!screens.contains("UserDefaults") && !screens.contains("@AppStorage") && !screens.contains("Keychain"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theCurrentNumberShowsThePlusOnePrefixFromTheRawPhone() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(screens.contains("Text(ChangeMobileDisplay.currentLine(phone: engine.currentPhone, text: engine.currentText))"))
        #expect(screens.contains("guard let phone, phone.hasPrefix(\"+1\") else { return text }"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theNoteRowTakesTheResolvedLineAsAValueSoItRendersWhenItFlips() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(screens.contains("let line: String?"))
        #expect(screens.contains("ChangeMobileLines(engine: engine, line: engine.failureLine(context: .start), context: .start, action: .start, identifier: \"mobile.error\")"))
        #expect(screens.contains("ChangeMobileLines(engine: engine, line: engine.failureLine(context: .verify), context: .verify, action: .verify, identifier: \"mobile.verify.error\")"))
        #expect(screens.contains("if let line, let failure = engine.flow.failure {"))
    }

    @Test(.enabled(if: !ChangeMobileWiringTests.source("ChangeMobileScreens.swift").isEmpty)) func theSendButtonIsFortySevenAndVerifyStacksResendBelowTheWaitWithExpiredInInk() {
        let screens = Self.source("ChangeMobileScreens.swift")
        #expect(screens.contains(".frame(minHeight: 47)") && Self.count(".frame(minHeight: 47)", in: screens) == 1)
        #expect(!screens.contains("HStack(spacing: 12)"))
        let parts = screens.components(separatedBy: "\"mobile.resend.wait\"")
        #expect(parts.count == 2 && parts[0].contains("\"mobile.verify\"") && parts[1].contains("Button(engine.resendLabel)"))
        #expect(screens.contains("failure == .codeExpired ? .primary : .destructive"))
        #expect(screens.contains("isFocused: $codeFocused)"))
    }
}
