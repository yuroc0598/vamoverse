import Foundation

public enum LevelPrompt {
    public static func needsLevel(needsRatingOrTier: Bool?, ratings: [Rating]?, tier: String?, draftHasRating: Bool) -> Bool {
        if let needsRatingOrTier { return needsRatingOrTier }
        return VamoFormat.levelSummary(ratings: ratings, tier: tier) == nil && !draftHasRating
    }
}
