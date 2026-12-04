import Foundation
import Testing
@testable import VamoKit

struct MapsLinkTests {
    @Test func aNameAndAddressBecomeOneEncodedAppleMapsQuery() {
        let url = MapsLink.url(name: "Fremont Tennis Center", address: "1 Main St, Fremont, CA")
        #expect(url?.absoluteString == "https://maps.apple.com/?q=Fremont%20Tennis%20Center%2C%201%20Main%20St%2C%20Fremont%2C%20CA")
    }

    @Test func aNameAloneOrAnAddressAloneStillLinks() {
        let nameOnly = MapsLink.url(name: "Mitchell Park", address: nil)
        let addressOnly = MapsLink.url(name: nil, address: "600 E Meadow Dr")
        #expect(nameOnly?.absoluteString == "https://maps.apple.com/?q=Mitchell%20Park")
        #expect(addressOnly?.absoluteString == "https://maps.apple.com/?q=600%20E%20Meadow%20Dr")
    }

    @Test func ampersandsPlusSignsAndSlashesAreEncodedNotInterpreted() {
        let url = MapsLink.url(name: "Smith & Sons Courts + Club", address: "12/14 Oak Ave")
        #expect(url?.absoluteString == "https://maps.apple.com/?q=Smith%20%26%20Sons%20Courts%20%2B%20Club%2C%2012%2F14%20Oak%20Ave")
    }

    @Test func nonAsciiTextIsPercentEncodedAsUtf8() {
        let url = MapsLink.url(name: "Café Parc", address: nil)
        #expect(url?.absoluteString == "https://maps.apple.com/?q=Caf%C3%A9%20Parc")
    }

    @Test func theQueryRoundTripsToExactlyTheVisibleText() {
        let name = "Smith & Sons Courts, Café"
        let address = "12/14 Oak Ave #3"
        let url = MapsLink.url(name: name, address: address)
        let components = url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) }
        let value = components?.queryItems?.first { $0.name == "q" }?.value
        #expect(value == "\(name), \(address)")
        #expect(components?.host == "maps.apple.com")
        #expect(components?.scheme == "https")
    }

    @Test func blankWhitespaceAndMissingInputIsInert() {
        let none = MapsLink.url(name: nil, address: nil)
        let empty = MapsLink.url(name: "", address: "")
        let spaces = MapsLink.url(name: "   ", address: "\n\t")
        #expect(none == nil && empty == nil && spaces == nil)
    }

    @Test func placeholdersAreInertAndNeverReachTheQuery() {
        let notSet = MapsLink.url(name: "Not set", address: nil)
        let tbd = MapsLink.url(name: "TBD", address: "  tba ")
        let dash = MapsLink.url(name: "—", address: nil)
        #expect(notSet == nil && tbd == nil && dash == nil)
        let mixed = MapsLink.url(name: "Not set", address: "600 E Meadow Dr")
        #expect(mixed?.absoluteString == "https://maps.apple.com/?q=600%20E%20Meadow%20Dr")
    }

    @Test func surroundingWhitespaceIsTrimmedFromTheVisibleText() {
        let url = MapsLink.url(name: "  Cuesta Park ", address: " 615 Cuesta Dr ")
        #expect(url?.absoluteString == "https://maps.apple.com/?q=Cuesta%20Park%2C%20615%20Cuesta%20Dr")
    }

    @Test func theVoiceOverLabelNamesTheVenueAndTheDestination() {
        let label = MapsLink.accessibilityLabel(name: "Cuesta Park", address: "615 Cuesta Dr")
        let none = MapsLink.accessibilityLabel(name: "Not set", address: nil)
        #expect(label == "Open Cuesta Park, 615 Cuesta Dr in Maps")
        #expect(none == nil)
    }

    @Test func aPlaceholderStaysVisibleTextEvenThoughItNeverLinks() {
        let shown = MapsLink.visible("  Not set ")
        let hidden = MapsLink.visible("   ")
        let link = MapsLink.url(name: "Not set", address: nil)
        #expect(shown == "Not set")
        #expect(hidden == nil)
        #expect(link == nil)
    }
}
