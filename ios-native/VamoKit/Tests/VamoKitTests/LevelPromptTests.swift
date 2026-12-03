import Foundation
import Testing
@testable import VamoKit

struct LevelPromptTests {
    private let stored = [Rating(system: "ntrp", value: 3.5, source: "self")]

    @Test func aChildWhoseLevelTheServerSaysIsSetGetsNoMissingRatingPrompt() {
        let shown = LevelPrompt.needsLevel(needsRatingOrTier: false, ratings: nil, tier: nil, draftHasRating: false)
        #expect(shown == false)
    }

    @Test func aChildWhoseLevelTheServerSaysIsMissingStillGetsTheGuidance() {
        let shown = LevelPrompt.needsLevel(needsRatingOrTier: true, ratings: nil, tier: nil, draftHasRating: false)
        let typing = LevelPrompt.needsLevel(needsRatingOrTier: true, ratings: nil, tier: nil, draftHasRating: true)
        #expect(shown)
        #expect(typing)
    }

    @Test func theServersAnswerBeatsWhateverTheLocalFieldsLookLike() {
        let contradicted = LevelPrompt.needsLevel(needsRatingOrTier: true, ratings: stored, tier: "beginner", draftHasRating: true)
        let satisfied = LevelPrompt.needsLevel(needsRatingOrTier: false, ratings: nil, tier: nil, draftHasRating: false)
        #expect(contradicted)
        #expect(satisfied == false)
    }

    @Test func whenTheServerSendsNoAnswerASavedTierOrRatingMeansTheLevelIsSet() {
        let withTier = LevelPrompt.needsLevel(needsRatingOrTier: nil, ratings: nil, tier: "beginner", draftHasRating: false)
        let withRating = LevelPrompt.needsLevel(needsRatingOrTier: nil, ratings: stored, tier: nil, draftHasRating: false)
        #expect(withTier == false)
        #expect(withRating == false)
    }

    @Test func whenTheServerSendsNoAnswerAndNothingIsSavedOrTypedTheGuidanceShows() {
        let empty = LevelPrompt.needsLevel(needsRatingOrTier: nil, ratings: nil, tier: nil, draftHasRating: false)
        let emptyList = LevelPrompt.needsLevel(needsRatingOrTier: nil, ratings: [], tier: nil, draftHasRating: false)
        let typed = LevelPrompt.needsLevel(needsRatingOrTier: nil, ratings: nil, tier: nil, draftHasRating: true)
        #expect(empty)
        #expect(emptyList)
        #expect(typed == false)
    }
}
