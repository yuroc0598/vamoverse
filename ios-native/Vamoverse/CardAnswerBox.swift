import SwiftUI

enum CardAnswerTone {
    static func fill(_ tone: String?) -> Color? {
        switch tone {
        case "wait": return Color(hex: 0xFFF1CF)
        case "yes": return Color(hex: 0xDCF1E4)
        case "no": return Color(hex: 0xFBE3E3)
        case "off": return Color(hex: 0xEEF1F0)
        default: return nil
        }
    }

    static func ink(_ tone: String?) -> Color {
        switch tone {
        case "wait": return Color(hex: 0x5A3A00)
        case "yes": return Color(hex: 0x1D4A33)
        case "no": return Color(hex: 0x7C1D24)
        default: return Color(hex: 0x3C4448)
        }
    }

    static func icon(_ tone: String?) -> String? {
        switch tone {
        case "wait": return "hourglass"
        case "yes": return "checkmark.circle.fill"
        case "no": return "xmark.circle.fill"
        case "off": return "minus.circle.fill"
        default: return nil
        }
    }
}

struct CardAnswerBox: View {
    let first: String
    let second: String?
    let tone: String?
    let idPrefix: String
    var stacked = false

    var body: some View {
        if let fill = CardAnswerTone.fill(tone) {
            let ink = CardAnswerTone.ink(tone)
            HStack(alignment: .top, spacing: 10) {
                if let icon = CardAnswerTone.icon(tone) {
                    Image(systemName: icon).font(.system(size: 20, weight: .semibold)).foregroundStyle(ink).padding(.top, 1)
                }
                answerText.foregroundStyle(ink)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(fill, in: RoundedRectangle(cornerRadius: 12))
            .accessibilityIdentifier("\(idPrefix).answer")
        } else {
            Text(second.map { "\(first). \($0)" } ?? first).font(.system(size: 14)).epText(.primary)
                .accessibilityIdentifier("\(idPrefix).answer")
        }
    }

    @ViewBuilder private var answerText: some View {
        if stacked, let second, !second.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(first).font(.system(size: 15, weight: .bold)).fixedSize(horizontal: false, vertical: true)
                Text(second).font(.system(size: 13))
            }
        } else if let second, !second.isEmpty {
            (Text(first).font(.system(size: 15, weight: .bold)) + Text(". \(second)").font(.system(size: 13))).fixedSize(horizontal: false, vertical: true)
        } else {
            Text(first).font(.system(size: 15, weight: .bold)).fixedSize(horizontal: false, vertical: true)
        }
    }
}
