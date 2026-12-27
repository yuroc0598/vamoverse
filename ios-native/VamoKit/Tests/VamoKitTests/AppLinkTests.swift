import Foundation
import Testing
@testable import VamoKit

struct AppLinkTests {
    @Test func parsesTheLinksTheServerWrites() {
        #expect(AppLink.parse("/b/bkg_1?t=abc&paid=1") == .booking(id: "bkg_1", token: "abc"))
        #expect(AppLink.parse("/b/bkg_1") == .booking(id: "bkg_1", token: nil))
        #expect(AppLink.parse("/s/ses_1?cancelled=1") == .session(id: "ses_1"))
        #expect(AppLink.parse("https://vamoverse.app/p/alex-rivera") == .provider(slug: "alex-rivera"))
        #expect(AppLink.parse("/p/alex-rivera?invite=ab12") == .provider(slug: "alex-rivera", invite: "ab12"))
        #expect(AppLink.parse("/settings/business#rates") == .prices)
        #expect(AppLink.destination(screen: "publicPage", params: [:], query: [:]) == .myPublicPage)
        #expect(AppLink.destination(screen: "prices", params: [:], query: [:]) == .prices)
        #expect(AppLink.destination(screen: "cancelRules", params: [:], query: [:]) == .cancelRules)
        #expect(AppLink.destination(screen: "students", params: [:], query: [:]) == .students)
        #expect(AppLink.destination(screen: "invite", params: [:], query: [:]) == .invite)
        #expect(AppLink.parse("/settings/business#cancel-rules") == .cancelRules)
        #expect(AppLink.parse("/settings/business") == .business(welcome: false))
        #expect(AppLink.parse("/students") == .students)
        #expect(AppLink.parse("vamoverse://p/alex-rivera") == .provider(slug: "alex-rivera"))
        #expect(AppLink.parse("/money#card") == .payouts(returned: false))
        for method in ["how", "venmo", "zelle", "cash"] { #expect(AppLink.parse("/money#\(method)") == .gettingPaid) }
        #expect(AppLink.parse("/money") == .money(month: nil))
        #expect(AppLink.parse("/messages/cnv_1") == .conversation(id: "cnv_1"))
        #expect(AppLink.parse("/messages") == .messages)
        #expect(AppLink.parse("/today?package=1") == .home)
        #expect(AppLink.parse("/settings/family?welcome=1") == .family(welcome: true))
        #expect(AppLink.parse("/settings/family#ply_abc") == .family(welcome: false, kid: "ply_abc"))
        #expect(AppLink.parse("/settings/family#add") == .family(welcome: false, kid: "add"))
        #expect(AppLink.family(welcome: false, kid: "add").path == "/settings/family#add")
        #expect(AppLink.parse("/settings/family#nope") == .family(welcome: false))
        #expect(AppLink.parse("/settings") == .settings)
        #expect(AppLink.parse("/notifications") == .notifications)
    }

    @Test func setupStepLinksOpenTheWizardAtThatStep() {
        #expect(AppLink.parse("/settings/business?welcome=1&for=hitter&step=pay") == .business(welcome: true, offering: "hitter", step: "pay"))
        #expect(AppLink.parse("/settings/business?for=coach&step=hours") == .business(welcome: false, offering: "coach", step: "hours"))
        #expect(AppLink.business(welcome: true, offering: "hitter", step: "pay").path == "/settings/business?welcome=1&for=hitter&step=pay")
        #expect(AppLink.business(welcome: false).path == "/settings/business")
        #expect(AppLink.parse("/settings/business?for=hitter&step=offer&edit=1") == .business(welcome: false, offering: "hitter", step: "offer", edit: true))
        #expect(AppLink.business(welcome: false, offering: "hitter", step: "offer", edit: true).path == "/settings/business?for=hitter&step=offer&edit=1")
    }

    @Test func providerScreensAndWebOnlyPaths() {
        #expect(AppLink.parse("/sessions/ses_1") == .manageSession(id: "ses_1"))
        #expect(AppLink.parse("/settings/payouts?returned=1") == .payouts(returned: true))
        #expect(AppLink.parse("/settings/business?welcome=1") == .business(welcome: true))
        #expect(AppLink.parse("/offerings/new") == .newOffering())
        #expect(AppLink.parse("/lessons/new") == .newLesson())
        #expect(AppLink.newLesson(date: "2026-12-07", time: "18:00").path == "/lessons/new?date=2026-12-07&time=18:00")
        #expect(AppLink.newOffering(kind: "hitting", date: "2026-12-05").path == "/offerings/new?kind=hitting&date=2026-12-05" && AppLink.newEvent(kind: "match").path == "/events/new?kind=match")
        #expect(AppLink.parse("/offerings/new?for=pl_1&kind=private&request=lrq_1") == .newOffering(kind: "private", forPlayer: "pl_1", request: "lrq_1"))
        #expect(AppLink.newOffering(kind: "private", forPlayer: "pl_1", request: "lrq_1").path == "/offerings/new?kind=private&for=pl_1&request=lrq_1")
        #expect(AppLink.parse("/money") == .money())
        #expect(AppLink.parse("/admin") == .web(path: "/admin"))
        #expect(AppLink.parse("/nope/1") == .web(path: "/nope/1"))
    }

    static let notYetNative: Set<String> = ["signIn", "newChat", "connectionRequest", "conversationInfo", "person"]

    @Test func everyNativeRouteInTheServerTableHasAScreenOrIsListedAsPending() {
        for route in AppLink.routes where route.target == "native" {
            if route.screen == "sessionDetail" {
                #expect(AppLink.parse("/sessions/detail?booking=bkg_1") == .booking(id: "bkg_1", token: nil))
                #expect(AppLink.parse("/sessions/detail?session=ses_1") == .manageSession(id: "ses_1"))
                #expect(AppLink.parse("/sessions/detail") == .web(path: "/sessions/detail"))
                #expect(AppLink.parse("/sessions/detail?booking=") == .web(path: "/sessions/detail?booking="))
                #expect(AppLink.parse("/sessions/detail?session=") == .web(path: "/sessions/detail?session="))
                continue
            }
            let sample = route.pattern.split(separator: "/").map { $0.hasPrefix(":") ? "x1" : String($0) }.joined(separator: "/")
            let link = AppLink.parse("/" + sample)
            if Self.notYetNative.contains(route.screen) {
                #expect(link == .web(path: "/" + sample), "\(route.screen) has a screen now; remove it from notYetNative")
            } else {
                if case .web = link { Issue.record("no native screen for \(route.screen) (\(route.pattern))") }
            }
        }
    }

    @Test func roundTripsEventAndMoneyPaths() {
        let links: [AppLink] = [
            .money(month: "2026-10"), .money(), .calendar, .hosting(), .newEvent(), .editEvent(id: "evt_1"),
            .manageEvent(id: "evt_1", tab: "signups"), .manageEvent(id: "evt_1"), .eventAttendance(eventId: "evt_1", dayId: "evd_1"),
            .event(id: "evt_1"), .event(id: "evt_1", option: "eop_1", partner: "abc"), .draw(eventId: "evt_1", optionId: "eop_1"),
            .registration(id: "reg_1", token: "t1"), .registration(id: "reg_1", token: nil),
            .registration(id: "reg_1", token: nil, day: "evd_2"), .registration(id: "reg_1", token: "t1", day: "evd_2"),
        ]
        #expect(links.map(\.path) == [
            "/money?month=2026-10", "/money", "/settings/calendar", "/events", "/events/new", "/events/evt_1/edit",
            "/events/evt_1?tab=signups", "/events/evt_1", "/events/evt_1/days/evd_1",
            "/e/evt_1", "/e/evt_1?option=eop_1&partner=abc", "/e/evt_1/draws/eop_1",
            "/r/reg_1?t=t1", "/r/reg_1", "/r/reg_1?day=evd_2", "/r/reg_1?t=t1&day=evd_2",
        ])
        let screens: [(String, [String: String], [String: String], AppLink?)] = [
            ("money", [:], ["month": "2026-10"], .money(month: "2026-10")),
            ("verifyPhone", [:], ["next": "/today"], .account),
            ("levelGate", [:], [:], .account),
            ("settingsCalendar", [:], [:], .calendar),
            ("hosting", [:], ["scope": "past"], .hosting()),
            ("hosting", [:], ["kind": "match"], .hosting(kind: "match")),
            ("calendar", [:], ["view": "week"], .coachCalendar(view: "week")),
            ("calendarWeek", ["start": "2026-11-30"], [:], .calendarWeek(start: "2026-11-30")),
            ("lessons", [:], ["schedule": "once"], .lessons(schedule: "once")),
            ("hitting", [:], [:], .hitting()),
            ("student", ["id": "ply_1"], [:], .student(id: "ply_1")),
            ("offeringNew", [:], ["kind": "hitting"], .newOffering(kind: "hitting")),
            ("eventNew", [:], ["kind": "match"], .newEvent(kind: "match")),
            ("eventNew", [:], ["kind": "camp", "date": "2026-12-05"], .newEvent(kind: "camp", date: "2026-12-05")),
            ("offeringNew", [:], ["date": "2026-12-05"], .newOffering(date: "2026-12-05")),
            ("offeringNew", [:], ["date": "2026-11-29", "time": "20:00"], .newOffering(date: "2026-11-29", time: "20:00")),
            ("lessonNew", [:], ["date": "2026-12-07", "time": "18:00"], .newLesson(date: "2026-12-07", time: "18:00")),
            ("eventEdit", ["id": "evt_1"], [:], .editEvent(id: "evt_1")),
            ("eventManage", ["id": "evt_1"], ["tab": "hosts"], .manageEvent(id: "evt_1", tab: "hosts")),
            ("eventAttendance", ["id": "evt_1", "dayId": "evd_1"], [:], .eventAttendance(eventId: "evt_1", dayId: "evd_1")),
            ("event", ["id": "evt_1"], ["option": "eop_1"], .event(id: "evt_1", option: "eop_1")),
            ("eventDraw", ["id": "evt_1", "optionId": "eop_1"], [:], .draw(eventId: "evt_1", optionId: "eop_1")),
            ("registration", ["id": "reg_1"], ["t": "t1", "paid": "1"], .registration(id: "reg_1", token: "t1")),
            ("registration", ["id": "reg_1"], ["day": "evd_2"], .registration(id: "reg_1", token: nil, day: "evd_2")),
            ("registration", ["id": "reg_1"], ["day": ""], .registration(id: "reg_1", token: nil)),
        ]
        for (screen, params, query, expected) in screens {
            #expect(AppLink.destination(screen: screen, params: params, query: query) == expected, "\(screen)")
        }
    }

    @Test func roundTripsToWebPaths() {
        for link in [AppLink.provider(slug: "alex-rivera"), .session(id: "ses_1"), .booking(id: "bkg_1", token: "t1"), .conversation(id: "c1"), .family(welcome: false)] {
            #expect(AppLink.parse(link.path) == (link == .family(welcome: false) ? .family(welcome: false) : link))
        }
    }

    @Test func myPageIsADistinctValueRouteAndStaysWebOnlyForDeepLinks() {
        #expect(AppLink.myPage != AppLink.account)
        #expect(Set<AppLink>([.myPage, .account, .myPage]).count == 2)
        #expect(AppLink.myPage.path == "/me/my-page" && AppLink.account.path == "/settings/account")
        let path: [AppLink] = [.myPage, .account]
        #expect(path == [AppLink.myPage, AppLink.account] && path.first == .myPage && path.last == .account)
        #expect(AppLink.parse("/me/my-page") == .web(path: "/me/my-page"))
        #expect(AppLink.parse(AppLink.myPage.path) == .web(path: "/me/my-page"))
        #expect(AppLink.parse("/settings/account") == .account && AppLink.parse(AppLink.account.path) == .account)
    }

    @Test func theAccountFragmentsOpenTheirOwnDestinationsAndTheProfileStaysTheDefault() {
        #expect(AppLink.parse("/settings/account#profile") == .account)
        #expect(AppLink.parse("/settings/account#notifications") == .accountNotifications)
        #expect(AppLink.parse("/settings/account#privacy") == .accountPrivacy)
        #expect(AppLink.parse("/settings/account#account") == .accountSecurity)
        #expect(AppLink.parse("/settings/account#password") == .accountSecurity)
        #expect(AppLink.parse("/settings/account#delete") == .accountDelete)
        #expect(AppLink.parse("/settings/account#unknown") == .account)
        #expect(AppLink.parse("/settings/account") == .account)
        let all: [AppLink] = [.account, .accountSecurity, .accountNotifications, .accountPrivacy, .accountDelete]
        #expect(Set(all).count == 5)
        #expect(AppLink.accountSecurity.path == "/settings/account#account" && AppLink.accountNotifications.path == "/settings/account#notifications" && AppLink.accountPrivacy.path == "/settings/account#privacy" && AppLink.accountDelete.path == "/settings/account#delete")
        for link in all { #expect(AppLink.parse(link.path) == link) }
    }

    @Test func theLevelAndVerificationScreensReachAWorkingDestination() {
        #expect(AppLink.destination(screen: "levelGate", params: [:], query: [:]) == .account)
        #expect(AppLink.destination(screen: "verifyPhone", params: [:], query: [:]) == .account)
    }

    @Test func onlyChatLinksCountAsChat() {
        #expect(AppLink.messages.isChat && AppLink.conversation(id: "cnv_1").isChat)
        #expect(!AppLink.find.isChat && !AppLink.settings.isChat && !AppLink.session(id: "ses_1").isChat)
    }
}
