import Foundation
import Testing
@testable import VamoKit

struct PhotoSourceRowsTests {
    @Test func theSheetAlwaysOffersTakeThenLibraryThenCancel() {
        #expect(PhotoSourceRows.rows(hasPhoto: false, cameraAvailable: true) == [.takePhoto, .chooseFromLibrary, .cancel])
        #expect(PhotoSourceRows.rows(hasPhoto: false, cameraAvailable: false) == [.cameraUnavailable, .chooseFromLibrary, .cancel])
    }

    @Test func removeSitsBetweenLibraryAndCancelOnlyWhenAPhotoExists() {
        #expect(PhotoSourceRows.rows(hasPhoto: true, cameraAvailable: true) == [.takePhoto, .chooseFromLibrary, .remove, .cancel])
        #expect(PhotoSourceRows.rows(hasPhoto: true, cameraAvailable: false) == [.cameraUnavailable, .chooseFromLibrary, .remove, .cancel])
    }
}
