import SwiftUI
import VamoKit

struct ProgressRadarView: View {
    let axes: [PlayerProgress.Axis]
    var hitting = false
    private let size: CGFloat = 220
    /// Axis labels sit outside the web at this fraction of the radius; their
    /// centers clear the canvas edge by (fraction − 1) × size / 2.
    private let labelFraction = 1.32
    /// Half the two-line axis label height (caption2 bold + 10pt), so the frame
    /// contains the whole label, not just its center.
    private let labelHalfHeight: CGFloat = 13
    /// Clear space kept between the lowest label and the Set-levels button.
    private let belowLabels: CGFloat = 16

    /// The frame contains every axis label (top/bottom/left/right) plus the
    /// gap below, so labels never draw into the button underneath.
    private var frameHeight: CGFloat {
        size + 2 * (CGFloat((labelFraction - 1) * Double(size) / 2) + labelHalfHeight + belowLabels)
    }

    var body: some View {
        ZStack {
            Canvas { context, canvas in
                let cx = canvas.width / 2
                let cy = canvas.height / 2
                let radius = min(canvas.width, canvas.height) / 2
                for ring in 1...ProgressRadar.rings {
                    var path = Path()
                    for index in 0..<axes.count {
                        let p = ProgressRadar.point(index: index, count: axes.count, fraction: Double(ring) / Double(ProgressRadar.rings), radius: radius, centerX: cx, centerY: cy)
                        index == 0 ? path.move(to: CGPoint(x: p.x, y: p.y)) : path.addLine(to: CGPoint(x: p.x, y: p.y))
                    }
                    path.closeSubpath()
                    context.stroke(path, with: .color(EP.hairline), lineWidth: 1)
                }
                for index in 0..<axes.count {
                    let p = ProgressRadar.point(index: index, count: axes.count, fraction: 1, radius: radius, centerX: cx, centerY: cy)
                    var spoke = Path()
                    spoke.move(to: CGPoint(x: cx, y: cy))
                    spoke.addLine(to: CGPoint(x: p.x, y: p.y))
                    context.stroke(spoke, with: .color(EP.hairline), lineWidth: 1)
                }
                var shape = Path()
                for (index, fraction) in ProgressRadar.fractions(axes).enumerated() {
                    let p = ProgressRadar.point(index: index, count: axes.count, fraction: fraction, radius: radius, centerX: cx, centerY: cy)
                    index == 0 ? shape.move(to: CGPoint(x: p.x, y: p.y)) : shape.addLine(to: CGPoint(x: p.x, y: p.y))
                }
                shape.closeSubpath()
                context.fill(shape, with: .color(EP.radarFill))
                context.stroke(shape, with: .color(EP.green), lineWidth: 2)
                for (index, fraction) in ProgressRadar.fractions(axes).enumerated() {
                    let p = ProgressRadar.point(index: index, count: axes.count, fraction: fraction, radius: radius, centerX: cx, centerY: cy)
                    var dot = Path()
                    dot.addArc(center: CGPoint(x: p.x, y: p.y), radius: 3, startAngle: .zero, endAngle: .degrees(360), clockwise: true)
                    context.fill(dot, with: .color(EP.green))
                }
                for ring in 1...ProgressRadar.rings {
                    let top = ProgressRadar.point(index: 0, count: axes.count, fraction: Double(ring) / Double(ProgressRadar.rings), radius: radius, centerX: cx, centerY: cy)
                    context.draw(Text("\(ring)").font(.system(size: 10)).foregroundStyle(SagePaint.secondaryText), at: CGPoint(x: top.x + 7, y: top.y + 5))
                }
            }
            .frame(width: size, height: size)
            ForEach(Array(axes.enumerated()), id: \.element.id) { index, axis in
                let p = ProgressRadar.point(index: index, count: axes.count, fraction: labelFraction, radius: Double(size) / 2, centerX: 0, centerY: 0)
                VStack(spacing: 0) {
                    Text(ProgressRadar.heading(axis)).font(.caption2.weight(.bold)).foregroundStyle(EP.ink)
                    if let line = ProgressRadar.lessonsLine(axis, hitting: hitting) {
                        Text(line).font(.system(size: 10)).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                .fixedSize()
                .offset(x: p.x, y: p.y)
            }
        }
        .frame(maxWidth: .infinity, minHeight: frameHeight)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ProgressRadar.accessibilitySummary(axes, hitting: hitting))
        .accessibilityIdentifier("student.radar")
    }
}

struct SetLevelsScreen: View {
    let playerId: String
    let name: String
    @State var progress: PlayerProgress
    let changed: @MainActor (PlayerProgress) -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var busy = false
    @Environment(\.dismiss) private var dismiss

    private var first: String { String(name.split(separator: " ").first ?? Substring(name)) }

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Levels · \(first)", back: { dismiss() })
        }) {
        List {
            ForEach(progress.axes) { axis in
                HStack {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(axis.label).font(.subheadline)
                        Text(axis.tierLabel).font(.caption).foregroundStyle(SagePaint.secondaryText)
                    }
                    Spacer(minLength: 8)
                    HStack(spacing: 6) {
                        ForEach(progress.tiers) { tier in
                            let on = axis.tier == tier.tier
                            Button { Task { await set(axis.skill, tier.tier) } } label: {
                                Text("\(tier.tier)").font(.footnote.weight(.bold))
                                    .foregroundStyle(on ? EP.white : EP.ink)
                                    .frame(width: 44, height: 44)
                                    .background(on ? EP.green : EP.white, in: Circle())
                                    .overlay(Circle().strokeBorder(EP.green, lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                            .disabled(busy || !progress.canSetLevel)
                            .accessibilityLabel("\(axis.label) \(tier.label)")
                            .accessibilityAddTraits(on ? .isSelected : [])
                            .accessibilityIdentifier("levels.\(axis.skill).\(tier.tier)")
                        }
                    }
                }
            }
        }
        }
    }

    private func set(_ skill: String, _ tier: Int) async {
        busy = true
        defer { busy = false }
        if let next = await perform(session, toasts, refresh: false, { () async throws(APIError) in
            try await session.api.run(.setProgressLevel, ProgressSetLevelInput(playerId: playerId, skill: skill, tier: tier))
        }) {
            progress = next
            changed(next)
        }
    }
}
