import Foundation
import Testing
@testable import VamoKit

struct FindStartTests {
    private func family(_ names: String...) -> FindViewer {
        FindViewer(children: names.map { FindChild(id: "ply_" + $0.lowercased(), firstName: $0) })
    }

    @Test func everyRowHasTheWebsitesAddress() {
        #expect(AppLink.findStart(.coaches).path == "/find?tab=players&role=coach")
        #expect(AppLink.findStart(.camps).path == "/find?what=camp&for=child")
        #expect(AppLink.findStart(.groups).path == "/find?what=group")
        #expect(AppLink.findStart(.partners).path == "/find?tab=players&role=player")
        #expect(AppLink.findStart(.tournaments).path == "/find?what=tournament")
        for start in [FindStart.coaches, .camps, .groups, .partners, .tournaments] { #expect(AppLink.parse(AppLink.findStart(start).path) == .findStart(start)) }
    }

    @Test func anAddressThatSaysNothingOpensTheOrdinaryFind() {
        for path in ["/find", "/find?what=nothing", "/find?tab=sessions", "/find?for=ply_other"] { #expect(AppLink.parse(path) == .find, "\(path)") }
        #expect(AppLink.parse("/find?tab=players&role=king") == .findStart(FindStart(players: true)))
        #expect(AppLink.findStart(.camps).activityScreen.name == "find")
    }

    @Test func onlyAnOnlyChildIsChosenWithItsLevel() {
        var one = FindFilters()
        one.what = .camp
        one.pickOnlyChild(family("Noah"))
        one.startPicked(family("Noah"))
        #expect(one.childId == "ply_noah" && !one.forSelf && !one.anyLevel && one.what == .camp)
        var none = FindFilters()
        none.pickOnlyChild(family())
        #expect(none.childId == nil && !none.forEveryone)
    }

    @Test func withSeveralChildrenNobodyIsChosenUntilTheParentChooses() {
        let two = family("Ian", "Jay")
        var filters = FindFilters()
        filters.what = .camp
        filters.pickOnlyChild(two)
        for _ in 1...2 {
            filters = filters.reconciled(two)
            filters.startPicked(two)
            #expect(filters.childId == nil && !filters.forSelf)
            #expect(filters.input(query: "", viewer: two).forPlayer == .browse, "every camp is listed, not only what fits the parent")
        }
        filters.toggleSelf()
        #expect(filters.forSelf && !filters.forEveryone && filters.input(query: "", viewer: two).forPlayer == .selfFit)
        filters.toggleChild("ply_jay")
        filters.startPicked(two)
        #expect(filters.childId == "ply_jay" && !filters.forEveryone)
        var ordinary = FindFilters()
        ordinary.startPicked(two)
        #expect(ordinary.forSelf, "Find opened from the dock still starts with Me")
    }
}
