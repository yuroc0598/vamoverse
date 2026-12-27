@preconcurrency import CoreLocation
import MapKit
import SwiftUI
import VamoKit

struct CourtOption: Equatable, Identifiable, Hashable {
    let id: String
    let name: String
    let active: Bool
    init(id: String, name: String, active: Bool = true) {
        self.id = id
        self.name = name
        self.active = active
    }
    init(_ court: Court) {
        self.init(id: court.id, name: court.name, active: court.active ?? true)
    }
    init(_ choice: EventNewDefaults.CourtChoice) {
        self.init(id: choice.id, name: choice.name, active: true)
    }
}

struct FoundCourt: Equatable, Identifiable {
    let id: String
    let name: String
    let address: String
    let latitude: Double
    let longitude: Double
    let placeId: String?
    let distanceMi: Double?
    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
    var distanceText: String? {
        distanceMi.map { String(format: "%.1f mi", $0) }
    }
}

@MainActor
final class CourtFinder: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published var query = ""
    @Published var results: [FoundCourt] = []
    @Published var searching = false
    @Published var userLocation: CLLocation?
    private let manager = CLLocationManager()
    private var started = false
    private var requestCount = 0

    func begin() {
        guard !started else { return }
        started = true
        if Bundle.main.object(forInfoDictionaryKey: "NSLocationWhenInUseUsageDescription") != nil {
            manager.delegate = self
            manager.requestWhenInUseAuthorization()
            manager.requestLocation()
        }
        applyMockLocationIfPresent()
        search()
    }

    private func applyMockLocationIfPresent() {
        guard userLocation == nil else { return }
        let args = ProcessInfo.processInfo.arguments
        guard let i = args.firstIndex(of: "-VamoMockLocation"), i + 1 < args.endIndex else { return }
        let parts = args[i + 1].split(separator: ",").compactMap { Double($0) }
        guard parts.count == 2 else { return }
        userLocation = CLLocation(latitude: parts[0], longitude: parts[1])
    }

    func search() {
        requestCount += 1
        let current = requestCount
        searching = true
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = term.isEmpty ? "tennis court" : term
        request.resultTypes = .pointOfInterest
        if let at = userLocation {
            request.region = MKCoordinateRegion(center: at.coordinate, latitudinalMeters: 16000, longitudinalMeters: 16000)
        }
        Task {
            let response = try? await MKLocalSearch(request: request).start()
            guard current == self.requestCount else { return }
            let origin = self.userLocation
            self.results = (response?.mapItems ?? []).compactMap { item in
                guard let name = item.name, let location = item.placemark.location else { return nil }
                let placemark = item.placemark
                let address = [placemark.thoroughfare, placemark.locality].compactMap { $0 }.joined(separator: ", ")
                let distanceMi = origin.map { location.distance(from: $0) / 1609.344 }
                let coordinate = location.coordinate
                let placeId: String? = if #available(iOS 18, *) { item.identifier?.rawValue } else { nil }
                let id = placeId ?? "\(name)|\(coordinate.latitude)|\(coordinate.longitude)"
                return FoundCourt(id: id, name: name, address: address, latitude: coordinate.latitude, longitude: coordinate.longitude, placeId: placeId, distanceMi: distanceMi)
            }.sorted {
                switch ($0.distanceMi, $1.distanceMi) {
                case let (a?, b?): return a < b
                case (nil, _?): return false
                default: return true
                }
            }
            self.searching = false
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        Task { @MainActor in
            self.userLocation = last
            self.search()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in
            switch manager.authorizationStatus {
            case .authorizedAlways, .authorizedWhenInUse:
                manager.requestLocation()
            default:
                break
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    }
}

struct CourtChipFlow: Layout {
    var spacing: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        layout(proposal: proposal, subviews: subviews).size
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let frames = layout(proposal: ProposedViewSize(width: bounds.width, height: nil), subviews: subviews, origin: bounds.origin).frames
        for index in subviews.indices {
            subviews[index].place(at: frames[index].origin, proposal: ProposedViewSize(width: frames[index].width, height: frames[index].height))
        }
    }
    private func layout(proposal: ProposedViewSize, subviews: Subviews, origin: CGPoint = .zero) -> (size: CGSize, frames: [CGRect]) {
        let maxWidth = proposal.width ?? .infinity
        var frames: [CGRect] = []
        var x = origin.x
        var y = origin.y
        var rowHeight: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > origin.x && x + size.width > maxWidth {
                x = origin.x
                y += rowHeight + spacing
                rowHeight = 0
            }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return (CGSize(width: maxWidth.isInfinite ? x : maxWidth, height: y + rowHeight - origin.y), frames)
    }
}

struct CourtPicker: View {
    @Binding var courtId: String
    @Binding var place: String
    let courts: [CourtOption]
    var scope = "court"
    var labelCaps = true
    var icon: String? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var finding = false
    @State private var added: [CourtOption] = []

    private var homes: [CourtOption] { courts.filter(\.active) }
    private var chips: [CourtOption] {
        var list = homes
        for option in added where !list.contains(option) { list.append(option) }
        if !courtId.isEmpty, let picked = (homes + added).first(where: { $0.id == courtId }), !list.contains(picked) {
            list.append(picked)
        }
        return list
    }
    private var pickedName: String? {
        (homes + added).first(where: { $0.id == courtId })?.name
    }
    private var orderedChips: [CourtOption] {
        guard !courtId.isEmpty, let index = chips.firstIndex(where: { $0.id == courtId }) else { return chips }
        var list = chips
        let picked = list.remove(at: index)
        return [picked] + list
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if labelCaps {
                HStack(spacing: 4) {
                    if let icon {
                        Image(systemName: icon).font(.caption).foregroundStyle(EP.green).accessibilityHidden(true)
                    }
                    Text("Court")
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                        .textCase(.uppercase)
                }
            } else {
                HStack(spacing: 4) {
                    if let icon {
                        Image(systemName: icon).font(.subheadline).foregroundStyle(EP.green).accessibilityHidden(true)
                    }
                    Text("Court")
                        .font(.subheadline)
                        .foregroundStyle(EP.text(.primary, on: .white))
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(orderedChips) { option in
                        CourtChip(title: option.name, selected: option.id == courtId, dashed: false) {
                            courtId = option.id
                        }
                        .accessibilityIdentifier("\(scope).chip.\(option.id)")
                    }
                }
            }
            CourtChip(title: "Find a court…", selected: false, dashed: true) {
                finding = true
            }
            .accessibilityIdentifier("\(scope).find")
            if courtId.isEmpty {
                FormField("Place", text: $place, prompt: "Mitchell Park, courts 1–4", identifier: "\(scope).place", boxed: true)
            } else if pickedName == nil {
                FormField("Place", text: $place, prompt: "Mitchell Park, courts 1–4", identifier: "\(scope).place", boxed: true)
            }
        }
        .sheet(isPresented: $finding) {
            FindCourtSheet(scope: scope) { saved in
                if !added.contains(saved) { added.append(saved) }
                courtId = saved.id
                place = ""
            } usePlace: { found in
                courtId = ""
                place = found.name
            }
        }
    }
}

private struct CourtChip: View {
    let title: String
    let selected: Bool
    let dashed: Bool
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(selected ? Color.white : (dashed ? EP.green : EP.ink))
                .padding(.horizontal, 12)
                .padding(.vertical, 7)
                .background(
                    RoundedRectangle(cornerRadius: 16)
                        .fill(selected ? EP.green : EP.white)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 16)
                        .strokeBorder(selected ? EP.green : (dashed ? EP.sage : EP.hairline), style: StrokeStyle(lineWidth: dashed && !selected ? 1.5 : 1, dash: dashed && !selected ? [6, 3] : []))
                )
        }
        .buttonStyle(.plain)
    }
}

struct FindCourtSheet: View {
    let scope: String
    let useSaved: (CourtOption) -> Void
    let usePlace: (FoundCourt) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(\.dismiss) private var dismiss
    @StateObject private var finder = CourtFinder()
    @State private var pickedId: String?
    @State private var addHome = true
    @State private var saving = false
    @State private var camera = MapCameraPosition.automatic
    @State private var query = ""

    private var visible: [FoundCourt] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return finder.results }
        return finder.results.filter { ($0.name + " " + $0.address).lowercased().contains(q) }
    }

    private var picked: FoundCourt? { finder.results.first(where: { $0.id == pickedId }) }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                List {
                    if finder.searching && finder.results.isEmpty {
                        Text("Searching…").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    } else if visible.isEmpty {
                        Text(query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "No courts nearby." : "No courts by that name.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    } else {
                        ForEach(visible) { result in
                            Button {
                                pickedId = result.id
                                camera = .region(MKCoordinateRegion(center: result.coordinate, latitudinalMeters: 800, longitudinalMeters: 800))
                            } label: {
                                HStack(spacing: 10) {
                                    VStack(alignment: .leading, spacing: 0) {
                                        Text(result.name).font(.system(size: 15)).foregroundStyle(.primary)
                                        if !result.address.isEmpty {
                                            Text(result.address).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                                        }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    if let distance = result.distanceText {
                                        Text(distance).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                                    }
                                    if pickedId == result.id {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 18, weight: .bold))
                                            .foregroundStyle(EP.green)
                                    }
                                }
                                .frame(minHeight: 38)
                                .padding(.leading, 29)
                                .padding(.trailing, 29)
                                .padding(.vertical, 11)
                                .background(pickedId == result.id ? EP.courtSelected : Color.clear, in: RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                            .listRowInsets(EdgeInsets())
                            .listRowSeparator(.hidden)
                            .accessibilityIdentifier("\(scope).result.\(result.id)")
                        }
                    }
                    if let picked {
                        Map(position: $camera, interactionModes: []) {
                            Marker(picked.name, coordinate: picked.coordinate)
                        }
                        .mapStyle(.standard)
                        .frame(height: 132)
                        .id("findcourt.picked")
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(EP.line, lineWidth: 1))
                        .padding(.top, 10)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        Button { addHome.toggle() } label: {
                            HStack(spacing: 10) {
                                Image(systemName: addHome ? "checkmark.square.fill" : "square")
                                    .font(.system(size: 22))
                                    .foregroundStyle(EP.green)
                                    .accessibilityHidden(true)
                                Text("Add to my home courts")
                                    .font(.system(size: 15))
                                    .foregroundStyle(EP.ink)
                            }
                        }
                        .buttonStyle(.plain)
                        .padding(.vertical, 12)
                        .padding(.horizontal, 2)
                        .listRowInsets(EdgeInsets())
                        .listRowSeparator(.hidden)
                        .accessibilityLabel("Add to my home courts")
                        .accessibilityIdentifier("\(scope).addHome")
                        EPPrimaryButton(title: saving ? "Saving…" : "Use this court", identifier: "\(scope).use", buttonHeight: 46, enabled: !saving) {
                            use(picked)
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                        .listRowSeparator(.hidden)
                    } else {
                        Text("Tap a court to preview it.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .listRowInsets(EdgeInsets())
                            .listRowSeparator(.hidden)
                    }
                }
                .listStyle(.plain)
                .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Name or address")
                .onChange(of: pickedId) { _, id in
                    if id != nil { proxy.scrollTo("findcourt.picked", anchor: .top) }
                }
                }
            }
            .navigationTitle("Find a court")
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("Close") { dismiss() }
                        .accessibilityIdentifier("\(scope).close")
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .dismissKeyboardOnTapOutside()
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { finder.begin() }
        }
    }

    private func use(_ picked: FoundCourt) {
        guard !saving else { return }
        if !addHome {
            usePlace(picked)
            dismiss()
            return
        }
        saving = true
        Task { @MainActor in
            defer { saving = false }
            let input = CourtInput(name: picked.name, address: picked.address.isEmpty ? nil : picked.address, notes: nil, bookingUrl: nil, bookingNote: nil, latitude: picked.latitude, longitude: picked.longitude, placeId: picked.placeId)
            if let saved: Court = await perform(session, toasts, { () async throws(APIError) in try await session.api.run(.addCourt, input) }) {
                toasts.success("Added to your home courts.")
                useSaved(CourtOption(saved))
                dismiss()
            }
        }
    }
}
