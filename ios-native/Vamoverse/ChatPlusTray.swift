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
    let people: [ThreadPerson]
    let canInvite: Bool
    let onInvitePlayers: ([String]) -> Void
    let onSendLocation: (Court) -> Void
    let onSendContact: (ChatContact) -> Void

    var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color(hex: 0xD9DEDC)).frame(height: 1)
            switch panel {
            case .tiles: tilesView
            case .invite: TrayInvitePanel(people: people, onBack: { panel = .tiles }, onDone: onInvitePlayers)
            case .location: TrayLocationPanel(onBack: { panel = .tiles }, onSend: onSendLocation)
            case .contact: TrayContactPanel(onBack: { panel = .tiles }, onSend: onSendContact)
            }
        }
        .frame(height: 270)
        .background(Color(hex: 0xEBF2EE))
        .accessibilityIdentifier("chat.tray")
    }

    private var tilesView: some View {
        HStack(alignment: .top, spacing: 12) {
            if canInvite {
                trayTile(title: "Invite", systemImage: "calendar") { panel = .invite }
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
    let onBack: () -> Void
    let onDone: ([String]) -> Void
    @State private var picked: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Invite", onBack: onBack)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(Array(people.enumerated()), id: \.element.id) { index, person in
                        Button { toggle(person.playerId) } label: {
                            HStack(spacing: 12) {
                                Avatar(name: person.name, photoUrl: nil, size: 32).accessibilityHidden(true)
                                Text(person.name).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                if index == 0 {
                                    Text("Parent").font(.caption).foregroundStyle(SagePaint.secondaryText)
                                        .accessibilityLabel("\(person.name), parent")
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
}

private struct TrayLocationPanel: View {
    let onBack: () -> Void
    let onSend: (Court) -> Void
    @Environment(SessionStore.self) private var session
    @State private var courts: [Court]?
    @State private var picked: Court?

    private var sendable: [Court] { (courts ?? []).filter { $0.latitude != nil && $0.longitude != nil } }

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Location", onBack: onBack)
            if let picked, let lat = picked.latitude, let lng = picked.longitude {
                ScrollView {
                    LocationCardView(location: SharedLocation(lat: lat, lng: lng, label: picked.name), address: picked.address, compact: true)
                        .padding(.horizontal, 16)
                }
                .frame(height: 158)
                TraySend(title: "Send", disabled: false, identifier: "chat.tray.location.send", axLabel: "Send location") { onSend(picked) }
            } else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(sendable) { court in
                            Button { picked = court } label: {
                                HStack(spacing: 8) {
                                    Image(systemName: "mappin").foregroundStyle(Color(hex: 0x4F7463))
                                    Text(court.name).font(.subheadline.weight(.medium)).foregroundStyle(EP.ink)
                                    Spacer(minLength: 8)
                                }
                                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                .padding(.horizontal, 16).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("chat.tray.court.\(court.id)")
                        }
                    }
                    .padding(.vertical, 4)
                }
                .frame(height: 158)
                TraySend(title: "Send", disabled: true, identifier: "chat.tray.location.send", axLabel: "Send location") {}
            }
        }
        .task { await load() }
    }

    private func load() async {
        guard courts == nil else { return }
        courts = (try? await session.api.run(.courtsList)) ?? []
    }
}

private struct TrayContactPanel: View {
    let onBack: () -> Void
    let onSend: (ChatContact) -> Void
    @Environment(SessionStore.self) private var session
    @State private var contacts: [ChatContact]?
    @State private var picked: ChatContact?

    private var adults: [ChatContact] { contacts ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            TrayHeader(title: "Contact", onBack: onBack)
            if let picked {
                ScrollView {
                    ContactCardView(contact: SharedContact(playerId: picked.target.playerId, providerId: picked.target.providerId, name: picked.label), roleLine: contactSubtitle(picked), onViewPage: nil, compact: true)
                        .padding(.horizontal, 16)
                }
                .frame(height: 158)
                TraySend(title: "Send", disabled: false, identifier: "chat.tray.contact.send", axLabel: "Send contact") { onSend(picked) }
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
                TraySend(title: "Send", disabled: true, identifier: "chat.tray.contact.send", axLabel: "Send contact") {}
            }
        }
        .task { await load() }
    }

    private func load() async {
        guard contacts == nil else { return }
        guard let all = try? await session.api.run(.messagesContacts) else { contacts = []; return }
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
            if let onViewPage {
                Button { onViewPage() } label: {
                    Text("View page ›").font(.subheadline.weight(.semibold)).foregroundStyle(Color(hex: 0x4F7463))
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("chat.contact.viewPage")
            }
        }
        .padding(10)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityIdentifier("chat.contact.card")
    }
}
