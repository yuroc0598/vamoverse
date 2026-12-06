import Foundation

enum AuthWireFixtures {
    struct Recorded {
        let status: Int
        let body: String
    }

    static let all: [String: Recorded] = [
        "send_ok": Recorded(status: 200, body: #"{"data":{"phone":"+14155550142","phoneText":"(415) 555-0142","expiresAt":"2026-12-06T23:14:03.276Z","resendAt":"2026-12-06T23:04:33.276Z","attemptsLeft":5}}"#),
        "send_resend_too_soon": Recorded(status: 429, body: #"{"error":{"code":"rate_limited","message":"Wait a few seconds before asking for another code.","details":{"reason":"resend_too_soon","resendAt":"2026-12-06T23:04:33.273Z"}}}"#),
        "send_invalid_phone": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Enter a valid mobile number.","details":{"reason":"invalid_phone","field":"phone"}}}"#),
        "send_phone_not_supported": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Only US and Canada mobile numbers are supported for now.","details":{"reason":"phone_not_supported","field":"phone"}}}"#),
        "verify_code_wrong": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code isn\u2019t right.","details":{"reason":"code_wrong","attemptsLeft":4,"field":"code"}}}"#),
        "verify_wrong_intent_no_code": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Send a code to this number first.","details":{"reason":"no_code"}}}"#),
        "signup_verify_token": Recorded(status: 200, body: #"{"data":{"completionToken":"eyJwIjoiKzE0MTU1NTUwMTQyIiwiZSI6MTc5NjU5ODgyNDA1NH0.SYNTHETICmacSYNTHETICmacSYNTHETICmac000000","expiresAt":"2026-12-06T23:14:03.303Z"}}"#),
        "complete_weak_password": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Use at least 8 characters.","details":{"reason":"weak_password","field":"password"}}}"#),
        "complete_bad_token_code_expired": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code has expired. Send a new one.","details":{"reason":"code_expired"}}}"#),
        "complete_ok": Recorded(status: 200, body: #"{"data":{"session":{"token":"SYNTHETICaccessTOKENforTESTSonly00000000000","refreshToken":"aus_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.SYNTHETICrefreshSECRETforTESTSonly000000000","expiresAt":"2026-12-07T00:04:03.369Z"},"next":"setup"}}"#),
        "complete_replay_sign_up_unavailable": Recorded(status: 409, body: #"{"error":{"code":"conflict","message":"That didn\u2019t work. Sign in with your number, or start again.","details":{"reason":"sign_up_unavailable"}}}"#),
        "send_signin_ok": Recorded(status: 200, body: #"{"data":{"phone":"+14155550001","phoneText":"(415) 555-0001","expiresAt":"2026-12-06T23:14:03.425Z","resendAt":"2026-12-06T23:04:33.425Z","attemptsLeft":5}}"#),
        "signin_verify_session": Recorded(status: 200, body: #"{"data":{"session":{"token":"SYNTHETICaccessTOKENforTESTSonly00000000000","refreshToken":"aus_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.SYNTHETICrefreshSECRETforTESTSonly000000000","expiresAt":"2026-12-07T00:04:03.433Z"},"next":"done"}}"#),
        "signin_verify_replay_no_code": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Send a code to this number first.","details":{"reason":"no_code"}}}"#),
        "password_wrong_pair": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That number and password don\u2019t match.","details":{"reason":"wrong_password","attemptsLeft":9}}}"#),
        "password_unknown_number": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That number and password don\u2019t match.","details":{"reason":"wrong_password","attemptsLeft":9}}}"#),
        "send_reset_ok": Recorded(status: 200, body: #"{"data":{"phone":"+14155550001","phoneText":"(415) 555-0001","expiresAt":"2026-12-06T23:14:03.584Z","resendAt":"2026-12-06T23:04:33.584Z","attemptsLeft":5}}"#),
        "reset_verify_session": Recorded(status: 200, body: #"{"data":{"session":{"token":"SYNTHETICaccessTOKENforTESTSonly00000000000","refreshToken":"aus_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.SYNTHETICrefreshSECRETforTESTSonly000000000","expiresAt":"2026-12-07T00:04:03.592Z"},"next":"setPassword"}}"#),
        "reset_account_me_restricted": Recorded(status: 200, body: #"{"data":{"userId":"usr_4f7d3ad5226b43fbb799cd0aa37b538e","email":"patpassword1@example.com","phone":"+14155550001","displayName":"Pat Password","username":"patpassword","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"ply_343ba427e17d44c187efc6e1a1633ca3","providerId":null,"phoneVerified":true,"next":"setPassword","hasPassword":true,"needsRatingOrTier":false,"canSkipLevel":true,"resettingPassword":true,"phoneText":"(415) 555-0001","tabs":[{"key":"calendar","label":"Calendar","path":"/calendar","badge":null},{"key":"chat","label":"Chat","path":"/messages","badge":null},{"key":"find","label":"Find","path":"/find","badge":null},{"key":"me","label":"Me","path":"/me","badge":null}],"add":[],"iconCount":0}}"#),
        "reset_other_command_setup_required": Recorded(status: 403, body: #"{"error":{"code":"forbidden","message":"Finish setting up your account to continue.","details":{"reason":"setup_required"}}}"#),
        "reset_complete_weak_password": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Use at least 8 characters.","details":{"reason":"weak_password","field":"password"}}}"#),
        "reset_complete_common_password": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That password is too easy to guess. Pick another one.","details":{"reason":"common_password","field":"password"}}}"#),
        "reset_complete_ok": Recorded(status: 200, body: #"{"data":{"session":{"token":"SYNTHETICaccessTOKENforTESTSonly00000000000","refreshToken":"aus_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.SYNTHETICrefreshSECRETforTESTSonly000000000","expiresAt":"2026-12-07T00:04:03.682Z"},"next":"done"}}"#),
        "reset_account_me_after": Recorded(status: 200, body: #"{"data":{"userId":"usr_4f7d3ad5226b43fbb799cd0aa37b538e","email":"patpassword1@example.com","phone":"+14155550001","displayName":"Pat Password","username":"patpassword","isAdmin":false,"adultConfirmed":true,"onboarded":true,"playerId":"ply_343ba427e17d44c187efc6e1a1633ca3","providerId":null,"phoneVerified":true,"next":"done","hasPassword":true,"needsRatingOrTier":false,"canSkipLevel":true,"phoneText":"(415) 555-0001","tabs":[{"key":"calendar","label":"Calendar","path":"/calendar","badge":null},{"key":"chat","label":"Chat","path":"/messages","badge":null},{"key":"find","label":"Find","path":"/find","badge":null},{"key":"me","label":"Me","path":"/me","badge":null}],"add":[],"iconCount":0}}"#),
        "reset_old_token_revoked_401": Recorded(status: 401, body: #"{"error":{"code":"unauthorized","message":"You were signed out. Please sign in again.","details":{"reason":"session_expired"}}}"#),
        "reset_complete_replay_with_old_token": Recorded(status: 401, body: #"{"error":{"code":"unauthorized","message":"You were signed out. Please sign in again.","details":{"reason":"session_expired"}}}"#),
        "reset_complete_with_ordinary_session_reset_required": Recorded(status: 403, body: #"{"error":{"code":"forbidden","message":"Start from Forgot password to set a new password.","details":{"reason":"reset_required"}}}"#),
        "reset_required_ordinary": Recorded(status: 403, body: #"{"error":{"code":"forbidden","message":"Start from Forgot password to set a new password.","details":{"reason":"reset_required"}}}"#),
        "send_rate_limited": Recorded(status: 429, body: #"{"error":{"code":"rate_limited","message":"Too many tries. Try again in 24 hours.","details":{"reason":"rate_limited","retryAt":"2026-12-07T23:04:03.712Z"}}}"#),
        "send_code_locked": Recorded(status: 429, body: #"{"error":{"code":"rate_limited","message":"Too many wrong codes for this number. Try again tomorrow.","details":{"reason":"code_locked","retryAt":"2026-12-07T23:04:03.745Z"}}}"#),
        "verify_attempt_0": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code isn\u2019t right.","details":{"reason":"code_wrong","attemptsLeft":4,"field":"code"}}}"#),
        "verify_attempt_1": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code isn\u2019t right.","details":{"reason":"code_wrong","attemptsLeft":3,"field":"code"}}}"#),
        "verify_attempt_2": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code isn\u2019t right.","details":{"reason":"code_wrong","attemptsLeft":2,"field":"code"}}}"#),
        "verify_attempt_3": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code isn\u2019t right.","details":{"reason":"code_wrong","attemptsLeft":1,"field":"code"}}}"#),
        "verify_attempt_4": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"Too many wrong codes. Send a new one.","details":{"reason":"too_many_attempts","attemptsLeft":0,"field":"code"}}}"#),
        "verify_code_expired": Recorded(status: 400, body: #"{"error":{"code":"bad_request","message":"That code has expired. Send a new one.","details":{"reason":"code_expired"}}}"#),
    ]

    static func get(_ name: String) -> Recorded { all[name]! }
}
