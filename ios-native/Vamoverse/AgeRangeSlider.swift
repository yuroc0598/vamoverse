import SwiftUI
import VamoKit

struct AgeRangeSlider: View {
    @Binding var lo: Int
    @Binding var hi: Int
    var identifier = "lessonForm.ages"
    @State private var trackWidth: CGFloat = 0

    private func value(at x: CGFloat) -> Int {
        guard trackWidth > 0 else { return AgeRange.min }
        return AgeRange.clamp(AgeRange.min + Int(round((x / trackWidth) * Double(AgeRange.max - AgeRange.min))))
    }

    private func tap(at x: CGFloat) {
        let v = value(at: x)
        if abs(v - lo) <= abs(v - hi) {
            lo = min(v, hi)
        } else {
            hi = max(v, lo)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(AgeRange.label(lo: lo, hi: hi))
                .font(.body)
                .bold()
                .accessibilityIdentifier("\(identifier).label")
            ZStack(alignment: .leading) {
                RoundedRectangle(cornerRadius: 3)
                    .fill(EP.sage)
                    .frame(height: 6)
                    .background(GeometryReader { proxy in
                        Color.clear.onAppear { trackWidth = proxy.size.width }
                            .onChange(of: proxy.size.width) { _, next in trackWidth = next }
                    })
                    .gesture(DragGesture(minimumDistance: 0).onEnded { drag in tap(at: drag.location.x) })
                RoundedRectangle(cornerRadius: 3)
                    .fill(EP.green)
                    .frame(width: max(0, trackWidth * (AgeRange.fraction(hi) - AgeRange.fraction(lo))), height: 6)
                    .offset(x: trackWidth * AgeRange.fraction(lo))
                    .allowsHitTesting(false)
                AgeHandle(value: lo, label: "Minimum age", identifier: "\(identifier).lo", width: trackWidth) { x in
                    lo = min(value(at: x), hi)
                }
                AgeHandle(value: hi, label: "Maximum age", identifier: "\(identifier).hi", width: trackWidth) { x in
                    hi = max(value(at: x), lo)
                }
            }
            .padding(.top, 18)
            .padding(.bottom, 10)
            .padding(.horizontal, 12)
            HStack {
                Text("\(AgeRange.min)").font(.caption).foregroundStyle(SagePaint.secondaryText)
                Spacer()
                Text("18+").font(.caption).foregroundStyle(SagePaint.secondaryText)
            }
            .padding(.horizontal, 12)
        }
        .padding(2)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(identifier)
    }
}

private struct AgeHandle: View {
    let value: Int
    let label: String
    let identifier: String
    let width: CGFloat
    let move: (CGFloat) -> Void
    @State private var startX: CGFloat? = nil

    var body: some View {
        Circle()
            .fill(Color.white)
            .frame(width: 24, height: 24)
            .overlay(Circle().stroke(EP.hairline, lineWidth: 1))
            .offset(x: width * AgeRange.fraction(value) - 12)
            .accessibilityLabel(label)
            .accessibilityValue("\(value)")
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: move(width * AgeRange.fraction(value + 1))
                case .decrement: move(width * AgeRange.fraction(value - 1))
                @unknown default: break
                }
            }
            .accessibilityIdentifier(identifier)
            .gesture(
                DragGesture()
                    .onChanged { drag in
                        let base = startX ?? width * AgeRange.fraction(value)
                        startX = base
                        move(max(0, min(width, base + drag.translation.width)))
                    }
                    .onEnded { _ in startX = nil }
            )
    }
}
