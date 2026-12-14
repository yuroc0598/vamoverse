import Testing
@testable import VamoKit

// Build-72 Me order: exact row arrays per role over the real MeLayout.orderedRowKeys.
struct MeOrderTests {
    @Test func alexOrdersStudentsLessonsMoney() {
        #expect(MeLayout.orderedRowKeys(["money", "lessons", "students"]) == ["students", "lessons", "money"])
    }

    @Test func samOrdersPlayersLessonsMoney() {
        #expect(MeLayout.orderedRowKeys(["money", "lessons", "players"]) == ["players", "lessons", "money"])
    }

    @Test func dualOrdersStudentsLessonsHittingMoney() {
        #expect(MeLayout.orderedRowKeys(["money", "lessons", "hitting", "students"]) == ["students", "lessons", "hitting", "money"])
    }

    @Test func shareStaysFirst() {
        #expect(MeLayout.orderedRowKeys(["share", "money", "lessons", "students"]) == ["share", "students", "lessons", "money"])
    }

    @Test func daveKeepsMoneyStartOrder() {
        #expect(MeLayout.orderedRowKeys(["money", "start"]) == ["money", "start"])
    }

    @Test func mayaAndNonProviderKeepServerOrder() {
        #expect(MeLayout.orderedRowKeys(["money", "start"]) == ["money", "start"])
        #expect(MeLayout.orderedRowKeys(["money"]) == ["money"])
        #expect(MeLayout.orderedRowKeys([]) == [])
    }
}
