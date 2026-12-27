import MapKit
import SwiftUI
import VamoKit

enum TrayPanel: Equatable {
    case tiles
    case invite
    case location
    case contact
}

struct ChatPlusTray: View {
    @Binding var panel: TrayPanel
    let threadId: String
    var peerFirst = ""
    let people: [ThreadPerson]
    var children: Set<String> = []
    let canInvite: Bool
    let onInvitePlayers: ([String]) -> Void
    let onSendLocation: (TrayPlace) -> Void
    let onSendContact: (ChatContact) -> Void

    var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color(hex: 0xD9DEDC)).frame(height: 1)
            switch panel {
            case .tiles: tilesView
            case .invite: TrayInvitePanel(people: people, children: children, onBack: { panel = .tiles }, onDone: onInvitePlayers)
            case .location: TrayLocationPanel(threadId: threadId, peerFirst: peerFirst, onBack: { panel = .tiles }, onSend: onSendLocation)
            case .contact: TrayContactPanel(peerFirst: peerFirst, onBack: { panel = .tiles }, onSend: onSendContact)
            }
        }
        .frame(height: 270)
        .background(Color(hex: 0xEBF2EE))
        .accessibilityIdentifier("chat.tray")
    }

    private var tilesView: some View {
        HStack(alignment: .top, spacing: 12) {
            if canInvite {
                trayTile(title: "Invite", systemImage: "calendar") {
                    if people.count == 1, let only = people.first {
                        onInvitePlayers([only.playerId])
                    } else {
                        panel = .invite
                    }
                }
                    .accessibilityIdentifier("chat.tray.invite")
            }
            trayTile(title: "Location", systemImage: "mappin") { panel = .location }
                .accessibilityIdentifier("chat.tray.location")
            trayTile(title: "Contact", systemImage: "person.text.rectangle") { panel = .contact }
                .accessibilityIdentifier("chat.tray.contact")
            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func trayTile(title: String, systemImage: String, action: @escaping () -> Void) -> some View {
        Button { action() } label: {
            VStack(spacing: 6) {
                Image(systemName: systemImage).font(.system(size: 22, weight: .semibold)).foregroundStyle(Color(hex: 0x4F7463))
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(EP.ink)
            }
            .frame(width: 76)
            .frame(minHeight: 64)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

struct TrayHeader: View {
    let title: String
    let onBack: () -> Void

    var body: some View {
    HStack(spacing: 4) {
        Button { onBack() } label: {
            Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color(hex: 0x4F7463))
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Back")
        .accessibilityIdentifier("chat.tray.back")
        Text(title).font(.headline).foregroundStyle(EP.ink)
        Spacer(minLength: 0)
    }
    .padding(.horizontal, 4)
    }
}

struct TraySend: View {
    let title: String
    let disabled: Bool
    let identifier: String
    let axLabel: String
    let action: () -> Void

    var body: some View {
    Button { action() } label: {
        Text(title).frame(maxWidth: .infinity)
    }
    .buttonStyle(EPButtonStyle(role: .primary))
    .disabled(disabled)
    .accessibilityIdentifier(identifier)
    .accessibilityLabel(axLabel)
    .padding(.horizontal, 16).padding(.vertical, 8)
    }
}

private struct TrayInvitePanel: View {
    let people: [ThreadPerson]
    let children: Set<String>
    let onBack: () -> Void
    let onDone: ([String]) -> Void
    @State private var picked: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Invite", onBack: onBack)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(people) { person in
                        Button { toggle(person.playerId) } label: {
                            HStack(spacing: 12) {
                                Avatar(name: person.name, photoUrl: nil, size: 32).accessibilityHidden(true)
                                Text(person.name).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                if let role = role(of: person) {
                                    Text(role).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityLabel("\(person.name), \(role.lowercased())")
                                }
                                Spacer(minLength: 8)
                                Image(systemName: picked.contains(person.playerId) ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 22)).foregroundStyle(picked.contains(person.playerId) ? Color(hex: 0x4F7463) : SagePaint.secondaryText)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.horizontal, 16).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("chat.tray.invite.\(person.playerId)")
                    }
                }
            }
            .frame(height: 154)
            TraySend(title: "Continue", disabled: picked.isEmpty, identifier: "chat.tray.invite.continue", axLabel: "Continue") {
                onDone(people.map(\.playerId).filter { picked.contains($0) })
            }
        }
    }

    private func toggle(_ id: String) {
        if picked.contains(id) { picked.remove(id) } else { picked.insert(id) }
    }

    private func role(of person: ThreadPerson) -> String? {
        if children.contains(person.playerId) { return "Child" }
        if !children.isEmpty { return "Parent" }
        return nil
    }
}

struct TrayPlace: Equatable {
    let id: String
    let title: String
    let sub: String
    let lat: Double
    let lng: Double
    let address: String?
}

@MainActor
private final class OneShotLocation: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var coordinate: CLLocationCoordinate2D?
    @Published var failed = false
    private let manager = CLLocationManager()
    private var started = false
    private var requested = false

    func start() {
        guard !started else { return }
        started = true
        guard Bundle.main.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") != nil else { failed = true; return }
        manager.delegate = self
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else {
            updateAuthorization()
        }
    }

    private func updateAuthorization() {
        switch manager.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse:
            guard !requested else { return }
            requested = true
            failed = false
            manager.requestLocation()
        case .denied, .restricted:
            requested = false
            coordinate = nil
            failed = true
        default:
            break
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        let lat = last.coordinate.latitude
        let lng = last.coordinate.longitude
        Task { @MainActor in
            guard self.requested else { return }
            self.coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lng)
            self.failed = false
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        Task { @MainActor in self.failed = true }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.updateAuthorization() }
    }
}

private struct TrayLocationPanel: View {
    let threadId: String
    let peerFirst: String
    let onBack: () -> Void
    let onSend: (TrayPlace) -> Void
    @Environment(SessionStore.self) private var session
    @StateObject private var pin = OneShotLocation()
    @State private var courts: [Court]?
    @State private var locations: [ThreadLocation]?
    @State private var picked: TrayPlace?

    private var sendable: [Court] { (courts ?? []).filter { $0.latitude != nil && $0.longitude != nil } }

    private var rows: [TrayPlace] {
        var out: [TrayPlace] = []
        if let at = pin.coordinate {
            out.append(TrayPlace(id: "pin", title: "Your current location", sub: "Share a one-time pin", lat: at.latitude, lng: at.longitude, address: nil))
        }
        let now = Date()
        let shared = locations ?? []
        out += shared.map { loc in
            let zone = TimeZone(identifier: loc.timezone) ?? .current
            let live = loc.startsAt <= now && now <= loc.endsAt
            let time = live ? placeRange(start: loc.startsAt, end: loc.endsAt, zone: zone) : placeDay(loc.startsAt, zone: zone)
            return TrayPlace(id: "loc:\(loc.id)", title: loc.title, sub: SharePlaces.locationSub(address: loc.address, session: loc.session, fallback: "\(live ? "Now" : "Upcoming") · \(time)"), lat: loc.lat, lng: loc.lng, address: nil)
        }
        out += SharePlaces.freshCourts(sendable, locations: shared).compactMap { court in
            guard let lat = court.latitude, let lng = court.longitude else { return nil }
            return TrayPlace(id: "court:\(court.id)", title: court.name,
                             sub: SharePlaces.courtSub(address: court.address),
                             lat: lat, lng: lng, address: court.address)
        }
        return out
    }

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Share location", onBack: onBack)
            if let picked {
                Button { self.picked = nil } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "mappin").foregroundStyle(Color(hex: 0x4F7463))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(picked.title).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                            Text(picked.sub).font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                        Spacer(minLength: 8)
                        Image(systemName: "checkmark.circle.fill").foregroundStyle(EP.green).font(.title3)
                            .accessibilityHidden(true)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .padding(.horizontal, 16).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("chat.tray.place.picked")
            }
            ScrollView {
                LazyVStack(spacing: 0) {
                    if pin.coordinate == nil, !pin.failed {
                        HStack(spacing: 8) {
                            Image(systemName: "mappin").foregroundStyle(Color(hex: 0x4F7463))
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Your current location").font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                Text("Locating…").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 8)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 16)
                        .accessibilityIdentifier("chat.tray.pin.locating")
                    }
                    if pin.failed {
                        HStack(spacing: 8) {
                            Image(systemName: "mappin.slash").foregroundStyle(SagePaint.secondaryText)
                            VStack(alignment: .leading, spacing: 1) {
                                Text("Your current location").font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                Text("Location unavailable").font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                            Spacer(minLength: 8)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 16)
                        .accessibilityIdentifier("chat.tray.pin.unavailable")
                    }
                    ForEach(rows, id: \.id) { place in
                        Button { picked = (picked == place ? nil : place) } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "mappin").foregroundStyle(Color(hex: 0x4F7463))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(place.title).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                    Text(place.sub).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                }
                                Spacer(minLength: 8)
                                Image(systemName: picked == place ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(picked == place ? EP.green : SagePaint.secondaryText).font(.title3)
                                    .accessibilityHidden(true)
                            }
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.horizontal, 16).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("chat.tray.place.\(place.id)")
                    }
                }
                .padding(.vertical, 4)
            }
            .frame(height: picked == nil ? 158 : 96)
            if let picked {
                TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: false, identifier: "chat.tray.location.send", axLabel: "Send location") { onSend(picked) }
            } else {
                TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: true, identifier: "chat.tray.location.send", axLabel: "Send location") {}
            }
        }
        .task { await load() }
        .onAppear { pin.start() }
    }

    private func load() async {
        guard courts == nil else { return }
        async let courtsRead = session.api.run(.listCourts, NoInput())
        async let locationsRead = session.api.run(.listThreadLocations, ThreadEventsInput(threadId: threadId))
        courts = (try? await courtsRead) ?? []
        locations = (try? await locationsRead)?.locations ?? []
    }
}

private func placeRange(start: Date, end: Date, zone: TimeZone) -> String {
    let f = DateFormatter()
    f.timeZone = zone
    f.locale = Locale(identifier: "en_US")
    f.dateFormat = "h a"
    let s = f.string(from: start).split(separator: " "), e = f.string(from: end).split(separator: " ")
    if s.count == 2, e.count == 2, s[1] == e[1] { return "\(s[0])–\(e.joined(separator: " "))" }
    return "\(s.joined(separator: " "))–\(e.joined(separator: " "))"
}

private func placeDay(_ start: Date, zone: TimeZone) -> String {
    let f = DateFormatter()
    f.timeZone = zone
    f.locale = Locale(identifier: "en_US")
    f.dateFormat = "EEE, h:mm a"
    return f.string(from: start)
}

private struct TrayContactPanel: View {
    let peerFirst: String
    let onBack: () -> Void
    let onSend: (ChatContact) -> Void
    @Environment(SessionStore.self) private var session
    @State private var contacts: [ChatContact]?
    @State private var picked: ChatContact?

    private var adults: [ChatContact] { contacts ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Share contact", onBack: onBack)
            if let picked {
                ScrollView {
                    ContactCardView(contact: SharedContact(playerId: picked.target.playerId, providerId: picked.target.providerId, name: picked.label), roleLine: contactSubtitle(picked), onViewPage: nil, compact: true)
                        .padding(.horizontal, 16)
                }
                .frame(height: 158)
                TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: false, identifier: "chat.tray.contact.send", axLabel: "Send contact") { onSend(picked) }
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(adults) { contact in
                            Button { picked = contact } label: {
                                HStack(spacing: 12) {
                                    Avatar(name: contact.label, photoUrl: nil, size: 32).accessibilityHidden(true)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(contact.label).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                        if let sub = contactSubtitle(contact) {
                                            Text(sub).font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        }
                                    }
                                    Spacer(minLength: 8)
                                    Image(systemName: "circle")
                                        .foregroundStyle(SagePaint.secondaryText).font(.title3)
                                        .accessibilityHidden(true)
                                }
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .padding(.horizontal, 16).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("chat.tray.contact.\(contact.username)")
                        }
                    }
                    .padding(.vertical, 4)
                }
                .frame(height: 158)
                TraySend(title: SharePlaces.sendTitle(peerFirst: peerFirst), disabled: true, identifier: "chat.tray.contact.send", axLabel: "Send contact") {}
            }
        }
        .task { await load() }
    }

    private func load() async {
        guard contacts == nil else { return }
        guard let all = try? await session.api.run(.listChatContacts, NoInput()) else { contacts = []; return }
        contacts = ShareContacts.shareable(all)
    }
}

func contactSubtitle(_ contact: ChatContact) -> String? {
    let role = contact.roleLabel?.trimmingCharacters(in: .whitespacesAndNewlines)
    let city = contact.area?.trimmingCharacters(in: .whitespacesAndNewlines)
    let parts = [role, city].compactMap { $0 }.filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
}

struct LocationCardView: View {
    let location: SharedLocation
    let address: String?
    var compact = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Map(position: .constant(.region(MKCoordinateRegion(
                center: CLLocationCoordinate2D(latitude: location.lat, longitude: location.lng),
                span: MKCoordinateSpan(latitudeDelta: 0.02, longitudeDelta: 0.02)))), interactionModes: []) {
                    Marker(location.label ?? "Location", coordinate: CLLocationCoordinate2D(latitude: location.lat, longitude: location.lng))
                }
                .frame(height: compact ? 84 : 140)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            HStack(spacing: 8) {
                Image(systemName: "mappin").foregroundStyle(Color(hex: 0x4F7463))
                VStack(alignment: .leading, spacing: 1) {
                    Text(location.label ?? "Shared location").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                    if let address, !address.isEmpty {
                        Text(address).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 8)
            }
            Button { openMaps() } label: {
                Text("Open in Maps ›").font(.subheadline.weight(.semibold)).foregroundStyle(Color(hex: 0x4F7463))
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("chat.location.openMaps")
        }
        .padding(10)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityIdentifier("chat.location.card")
    }

    private func openMaps() {
        #if canImport(UIKit)
        let q = (location.label ?? "Shared location").addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        if let url = URL(string: "http://maps.apple.com/?ll=\(location.lat),\(location.lng)&q=\(q)") {
            UIApplication.shared.open(url)
        }
        #endif
    }
}

struct ContactCardView: View {
    let contact: SharedContact
    let roleLine: String?
    var onViewPage: (() -> Void)?
    var compact = false

    var body: some View {
        Group {
            if let view = onViewPage {
                Button(action: view) { content }
                    .buttonStyle(.plain)
                    .accessibilityLabel("View page")
                    .accessibilityIdentifier("chat.contact.viewPage")
            } else {
                content
            }
        }
        .padding(10)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityIdentifier("chat.contact.card")
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Avatar(name: contact.name ?? "Contact", photoUrl: nil, size: 40).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(contact.name ?? "Shared contact").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                    if let roleLine, !roleLine.isEmpty {
                        Text(roleLine).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 8)
            }
            if onViewPage != nil {
                Text("View page ›").font(.subheadline.weight(.semibold)).foregroundStyle(Color(hex: 0x4F7463))
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .accessibilityHidden(true)
            }
        }
    }
}
