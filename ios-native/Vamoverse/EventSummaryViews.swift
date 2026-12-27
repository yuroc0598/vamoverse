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
    var extras: [String] = []
    var titleId = "eventSummary.title"
    var timeId = "eventSummary.time"

    private var tint: Color { EventKindTheme.color(kind) }
    private var fill: Color { KindStyle.typeFillInk(EventKindTheme.styleKey(kind))?.fill ?? tint.opacity(0.12) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: EventKindTheme.icon(kind))
                    .font(.system(size: 21, weight: .semibold))
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(dateLine)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(tint)
            }
            .accessibilityIdentifier("eventSummary.type")
            Text(title)
                .font(.system(size: 23, weight: .bold))
                .foregroundStyle(Color(hex: 0x172327))
                .accessibilityIdentifier(titleId)
            HStack(spacing: 6) {
                Image(systemName: "clock")
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                Text(timeLine)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(Color(hex: 0x172327))
                if let duration {
                    Text(duration)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(tint)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .background(Color.white, in: Capsule())
                        .accessibilityIdentifier("eventSummary.duration")
                }
            }
            .accessibilityIdentifier(timeId)
            if MapsLink.visible(placeName) != nil || MapsLink.visible(placeAddress) != nil {
                Divider().overlay(tint.opacity(0.25))
                HStack(spacing: 6) {
                    Image(systemName: "mappin.and.ellipse")
                        .foregroundStyle(tint)
                        .accessibilityHidden(true)
                    PlaceLink(name: placeName, address: placeAddress, fixedInk: true)
                    Spacer(minLength: 4)
                    if MapsLink.url(name: placeName, address: placeAddress) != nil {
                        Image(systemName: "arrow.up.right")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(tint)
                            .accessibilityHidden(true)
                    }
                }
                .frame(minHeight: 44)
                .accessibilityIdentifier("eventSummary.place")
            }
            ForEach(Array(extras.enumerated()), id: \.offset) { _, line in
                Text(line).font(.system(size: 13)).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventSummary.extra")
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(fill, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .overlay(alignment: .topTrailing) {
            CourtLinesMark(color: tint)
                .padding(.top, 10).padding(.trailing, 12)
                .accessibilityHidden(true)
        }
        .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("eventSummary.card")
    }
}

struct CourtLinesMark: View {
    let color: Color
    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 4, style: .continuous)
                .stroke(color.opacity(0.085), lineWidth: 5)
                .frame(width: 120, height: 80)
            Rectangle()
                .fill(color.opacity(0.085))
                .frame(width: 110, height: 5)
            Rectangle()
                .fill(color.opacity(0.085))
                .frame(width: 5, height: 70)
        }
        .rotationEffect(.degrees(32))
        .frame(width: 90, height: 70)
        .clipped()
    }
}

enum EventPillStyle: Sendable {
    case paid, unpaid, neutral
}

struct EventWhiteCard: View {
    var playerName: String?
    var playerId: String?
    var playerCaption: String = "Player"
    var playerPhotoUrl: String? = nil
    var coachName: String? = nil
    var coachCaption: String = "Coach"
    var coachPhotoUrl: String? = nil
    var onCoachTap: (() -> Void)? = nil
    var priceText: String?
    var onPriceTap: (() -> Void)? = nil
    var pillText: String?
    var pillStyle: EventPillStyle = .neutral

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let playerName {
                personRow(caption: playerCaption, name: playerName, photoUrl: playerPhotoUrl, id: "eventWhite.player", link: playerId.map { AppLink.student(id: $0) }, tap: nil)
                Divider().overlay(EP.hairline).padding(.leading, 52)
            }
            if let coachName {
                personRow(caption: coachCaption, name: coachName, photoUrl: coachPhotoUrl, id: "eventWhite.coach", link: nil, tap: onCoachTap)
                Divider().overlay(EP.hairline).padding(.leading, 52)
            }
            if priceText != nil || pillText != nil {
                priceRow
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("eventWhite.card")
    }

    private var priceRow: some View {
        let row = HStack(spacing: 12) {
            Image(systemName: "creditcard")
                .font(.subheadline)
                .foregroundStyle(EP.ink)
                .frame(width: 40, height: 40)
                .background(Circle().fill(Color(hex: 0xEFF2F4)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Price").font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text(priceText ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
            }
            Spacer(minLength: 8)
            if let pillText {
                pricePill(pillText)
            }
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityIdentifier("eventWhite.price")
        if let onPriceTap {
            return AnyView(Button(action: onPriceTap) { row }.buttonStyle(.plain))
        }
        return AnyView(row)
    }

    private func personRow(caption: String, name: String, photoUrl: String?, id: String, link: AppLink?, tap: (() -> Void)?) -> some View {
        let row = HStack(spacing: 12) {
            Avatar(name: name, photoUrl: photoUrl, size: 40).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(caption).font(.caption).foregroundStyle(SagePaint.secondaryText)
                Text(name).font(.subheadline.weight(.semibold)).foregroundStyle(EP.ink)
            }
            Spacer(minLength: 8)
            if link != nil || tap != nil {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(SagePaint.secondaryText)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityIdentifier(id)
        if let link {
            return AnyView(NavigationLink(value: link) { row }.buttonStyle(.plain))
        }
        if let tap {
            return AnyView(Button(action: tap) { row }.buttonStyle(.plain))
        }
        return AnyView(row)
    }

    private func pricePill(_ text: String) -> some View {
        let label = HStack(spacing: 4) {
            if pillStyle == .paid {
                Image(systemName: "checkmark").font(.caption.weight(.bold)).accessibilityHidden(true)
            } else if pillStyle == .unpaid {
                Image(systemName: "clock").font(.caption.weight(.bold)).accessibilityHidden(true)
            }
            Text(text).font(.caption.weight(.semibold))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .accessibilityIdentifier("eventWhite.pill")
        switch pillStyle {
        case .paid:
            return AnyView(label.foregroundStyle(Color(hex: 0x295D47)).background(Color(hex: 0xE6F5EB), in: Capsule()))
        case .unpaid:
            return AnyView(label.foregroundStyle(Color(hex: 0x74500F)).padding(1)
                .background(Color(hex: 0xFFF6DF), in: Capsule())
                .overlay(Capsule().strokeBorder(Color(hex: 0xAA7722), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))))
        case .neutral:
            return AnyView(label.foregroundStyle(Color(hex: 0x475759)).background(Color(hex: 0xEFF2F4), in: Capsule()))
        }
    }
}

struct CapacityMeter: View {
    let taken: Int
    let capacity: Int
    let waitlisted: Int
    var offered: Int = 0
    let tint: Color

    private var spotsLeft: Int { max(0, capacity - taken - offered) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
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
                if spotsLeft > 0 {
                    Text(spotsLeft == 1 ? "1 spot left" : "\(spotsLeft) spots left")
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                } else if offered == 0 {
                    Text("Full")
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                }
                if offered > 0, let line = ClassWaitlistLogic.offersHeadline(offered: offered) {
                    Text(line)
                        .font(.caption)
                        .foregroundStyle(SagePaint.secondaryText)
                }
                if waitlisted > 0, let line = ClassWaitlistLogic.waitHeadline(waiting: waitlisted) {
                    Text(line)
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
