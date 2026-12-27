import SwiftUI
import VamoKit

struct ClassChatModeSection: View {
    let mode: ClassChats.Mode
    let weeks: Int?
    let onMode: (ClassChats.Mode) -> Void
    let onWeeks: () -> Void

    var body: some View {
        Section {
            modeRow(.one, title: "One chat for all dates", subtitle: nil, icon: "message")
            modeRow(.dates, title: "One chat per date", subtitle: "Plus a General chat for everyone", icon: "message.badge.waveform")
            if mode == .dates {
                Button { onWeeks() } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "clock").frame(width: 16).foregroundStyle(SagePaint.secondaryText)
                        Text("Archive old date chats").epText(.primary)
                        Spacer(minLength: 0)
                        Text(ClassChats.weeksLabel(weeks)).foregroundStyle(SagePaint.secondaryText)
                        Image(systemName: "chevron.right").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("group.settings.chat.weeks")
            }
        } header: {
            SageHeader("Chat")
        }
    }

    private func modeRow(_ value: ClassChats.Mode, title: String, subtitle: String?, icon: String) -> some View {
        let selected = value == mode
        return Button { if !selected { onMode(value) } } label: {
            HStack(spacing: 10) {
                Image(systemName: icon).frame(width: 16).foregroundStyle(SagePaint.secondaryText)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).epText(.primary)
                    if let subtitle {
                        Text(subtitle).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 0)
                if selected {
                    Image(systemName: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                }
            }
            .padding(12)
            .background(selected ? EP.tintMint : Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("group.settings.chat.mode.\(value.rawValue)")
    }
}

struct ClassChatWeeksScreen: View {
    let weeks: Int?
    let onPick: (Int?) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: "Archive old date chats", back: { dismiss() })
        }) {
            List(ClassChats.weeksOptions, id: \.label) { option in
                Button { onPick(option.weeks) } label: {
                    HStack(spacing: 10) {
                        Text(option.label).epText(.primary)
                        Spacer(minLength: 0)
                        if option.weeks == weeks {
                            Image(systemName: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(EP.green)
                        }
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("group.settings.chat.weeks.\(option.label)")
            }
            .listStyle(.plain)
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}
