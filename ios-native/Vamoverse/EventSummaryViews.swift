import SwiftUI
import VamoKit

enum EventKindTheme {
    static func styleKey(_ kind: String) -> String {
        switch kind {
        case "private": "lesson"
        case "semi_private", "group": "group_lesson"
        case "hitting": "hitting"
        case "camp": "camp"
        case "tournament", "match": "tournament"
        default: "lesson"
        }
    }

    static func color(_ kind: String) -> Color {
        KindStyle.typeColor(styleKey(kind)) ?? EP.green
    }

    static func icon(_ kind: String) -> String {
        KindStyle(styleKey(kind)).icon
    }
}

enum EventDurationText {
    static func label(start: Date, end: Date) -> String? {
        let minutes = max(0, Int(end.timeIntervalSince(start) / 60))
        guard minutes > 0 else { return nil }
        if minutes >= 120, minutes % 60 == 0 { return "\(minutes / 60) hr" }
        return "\(minutes) min"
    }
}

struct EventSummaryCard: View {
    let kind: String
    let dateLine: String
    let title: String
    let timeLine: String
    let duration: String?
    let placeName: String?
    let placeAddress: String?
    var titleId = "eventSummary.title"
    var timeId = "eventSummary.time"

    private var tint: Color { EventKindTheme.color(kind) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: EventKindTheme.icon(kind))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(dateLine)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(tint)
            }
            .accessibilityIdentifier("eventSummary.type")
            Text(title)
                .font(.title3.weight(.bold))
                .foregroundStyle(EP.ink)
                .accessibilityIdentifier(titleId)
            HStack(spacing: 6) {
                Image(systemName: "clock")
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(timeLine)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.ink)
                if let duration {
                    Text(duration)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(tint)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(EP.white, in: Capsule())
                        .accessibilityIdentifier("eventSummary.duration")
                }
            }
            .accessibilityIdentifier(timeId)
            if MapsLink.visible(placeName) != nil || MapsLink.visible(placeAddress) != nil {
                HStack(spacing: 6) {
                    Image(systemName: "mappin.and.ellipse")
                        .foregroundStyle(tint)
                        .accessibilityHidden(true)
                    PlaceLink(name: placeName, address: placeAddress)
                    Spacer(minLength: 4)
                    if MapsLink.url(name: placeName, address: placeAddress) != nil {
                        Image(systemName: "arrow.up.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(tint)
                            .accessibilityHidden(true)
                    }
                }
                .accessibilityIdentifier("eventSummary.place")
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.12), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("eventSummary.card")
    }
}

struct CapacityMeter: View {
    let taken: Int
    let capacity: Int
    let waitlisted: Int
    let tint: Color

    private var spotsLeft: Int { max(0, capacity - taken) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("\(taken) of \(capacity) booked")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(EP.ink)
                .accessibilityIdentifier("capacityMeter.count")
            if capacity <= 32 {
                HStack(spacing: 3) {
                    ForEach(0..<capacity, id: \.self) { index in
                        Circle()
                            .fill(index < taken ? tint : EP.hairline)
                            .frame(width: 8, height: 8)
                            .accessibilityHidden(true)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(taken) of \(capacity) booked")
                .accessibilityIdentifier("capacityMeter.dots")
            } else {
                GeometryReader { proxy in
                    ZStack(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(EP.hairline)
                            .frame(height: 8)
                        RoundedRectangle(cornerRadius: 4, style: .continuous)
                            .fill(tint)
                            .frame(width: proxy.size.width * CGFloat(min(taken, capacity)) / CGFloat(max(capacity, 1)), height: 8)
                    }
                }
                .frame(height: 8)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(taken) of \(capacity) booked")
                .accessibilityIdentifier("capacityMeter.bar")
            }
            HStack(spacing: 8) {
                Text(spotsLeft == 0 ? "Full" : spotsLeft == 1 ? "1 spot left" : "\(spotsLeft) spots left")
                    .font(.caption)
                    .foregroundStyle(SagePaint.secondaryText)
                if waitlisted > 0 {
                    Text(waitlisted == 1 ? "1 on waitlist" : "\(waitlisted) on waitlist")
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                }
            }
            .accessibilityIdentifier("capacityMeter.foot")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("capacityMeter")
    }
}

enum PaymentMark {
    case paid, due, other
}

struct PaymentStatusPill: View {
    let text: String
    let mark: PaymentMark

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: mark == .paid ? "checkmark.circle.fill" : mark == .due ? "clock" : "circle")
                .font(.caption.weight(.semibold))
                .accessibilityHidden(true)
            Text(text)
                .font(.caption.weight(.semibold))
                .lineLimit(2)
                .multilineTextAlignment(.trailing)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 5)
        .background(mark == .paid ? EP.tintMint : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .foregroundStyle(mark == .paid ? EP.green : mark == .due ? Color(hex: 0x74500F) : SagePaint.secondaryText)
        .overlay {
            if mark == .due {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(Color(hex: 0xAA7722), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("paymentPill")
    }
}

struct SessionPeopleCard: View {
    struct BookingLine: Identifiable {
        let id: String
        let text: String
        let status: String
    }

    let coachName: String
    let coachLink: AppLink
    let bookings: [BookingLine]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            NavigationLink(value: coachLink) {
                HStack(spacing: 11) {
                    Avatar(name: coachName, photoUrl: nil, size: 34).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Coach").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        Text(coachName).font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
                    }
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(SagePaint.secondaryText).accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("session.people.coach")
            ForEach(bookings) { booking in
                Divider()
                NavigationLink(value: AppLink.booking(id: booking.id, token: nil)) {
                    HStack(spacing: 8) {
                        Text(booking.text).font(.subheadline).foregroundStyle(EP.ink)
                        Spacer(minLength: 8)
                        PaymentStatusPill(text: booking.status, mark: .other)
                    }
                    .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("session.people.booking.\(booking.id)")
            }
        }
        .padding(.horizontal, 13)
        .background(EP.white, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 15, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("session.people")
    }
}
