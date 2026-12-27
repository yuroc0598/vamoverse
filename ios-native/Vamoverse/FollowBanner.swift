import SwiftUI
import VamoKit

struct FollowBanner: View {
    let banner: FollowGate.Banner
    let canFollow: Bool
    let working: Bool
    let onFollow: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(banner.title).font(.subheadline.weight(.semibold)).epText(.primary)
                Text(banner.subtitle).font(.footnote).foregroundStyle(SagePaint.secondaryText)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if banner.button != nil, canFollow {
                Button {
                    onFollow()
                } label: {
                    Text(banner.button == .followBack ? "Follow back" : "Follow")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(EP.white)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(EP.green, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .disabled(working)
                .accessibilityIdentifier("conversation.followBanner.button")
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(EP.tintMint, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .padding(.horizontal).padding(.vertical, 8)
        .accessibilityIdentifier("conversation.followBanner")
    }
}

struct FollowCountdown: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(SagePaint.secondaryText)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
            .accessibilityIdentifier("conversation.messagesLeft")
    }
}

struct FollowExhausted: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(SagePaint.secondaryText)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal).padding(.vertical, 12)
            .chatComposerBarLook()
            .accessibilityIdentifier("conversation.exhausted")
    }
}
