import SwiftUI
import VamoKit

struct GroupChoiceMarkView: View {
    let selected: Bool
    @Environment(\.epActive) private var ep

    var body: some View {
        Group {
            if ep {
                EPCheck(isDone: selected)
            } else {
                ZStack {
                    Circle().fill(selected ? Color(hex: GroupSettingsLook.markSelectedFill) : Color.clear)
                    Circle().strokeBorder(Color(hex: selected ? GroupSettingsLook.markSelectedFill : GroupSettingsLook.markEmptyStroke), lineWidth: GroupSettingsLook.markStroke)
                    if selected { Image(systemName: "checkmark").font(.caption2.weight(.heavy)).foregroundStyle(Color(hex: GroupSettingsLook.markInk)) }
                }
            }
        }
        .frame(width: ep ? EmeraldPearl.Geometry.checkSize : GroupSettingsLook.markSize, height: ep ? EmeraldPearl.Geometry.checkSize : GroupSettingsLook.markSize)
        .accessibilityHidden(true)
    }
}

struct GroupChoiceLightLabel: View {
    let title: String
    let selected: Bool
    let hasChoice: Bool

    var body: some View {
        HStack(spacing: GroupSettingsLook.rowGap) {
            switch GroupSettingsLook.mark(light: true, hasChoice: hasChoice, selected: selected) {
            case .none: EmptyView()
            case .empty: GroupChoiceMarkView(selected: false)
            case .selected: GroupChoiceMarkView(selected: true)
            }
            Text(title)
            Spacer()
            if GroupSettingsLook.trailingCheck(light: true, hasChoice: hasChoice, selected: selected) {
                Image(systemName: "checkmark").foregroundStyle(Color.accentColor)
            }
        }
        .frame(minHeight: GroupSettingsLook.rowMinHeight)
        .contentShape(Rectangle())
    }
}

struct GroupChoiceRowLook: ViewModifier {
    let selected: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if ep {
            content.listRowBackground(selected ? EP.pearl : Color.clear)
        } else if GroupSettingsLook.highlighted(light: scheme == .light, selected: selected) {
            content.listRowBackground(
                Color(hex: GroupSettingsLook.selectedFill)
                    .overlay(Rectangle().strokeBorder(Color(hex: GroupSettingsLook.selectedBorder), lineWidth: GroupSettingsLook.selectedBorderWidth))
            )
        } else {
            content
        }
    }
}

struct GroupSettingsRowLabel: View {
    let title: String
    let summary: String?
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    var body: some View {
        if GroupSettingsLook.summaryBelow(light: scheme == .light) {
            VStack(alignment: .leading, spacing: GroupSettingsLook.summaryGap) {
                Text(title).font(.subheadline.weight(.semibold))
                if let summary { Text(summary).font(.footnote).foregroundStyle(ep ? EP.text(.secondary, on: .white) : Color.secondary) }
            }
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        } else {
            HStack {
                Text(title)
                Spacer()
                if let summary { Text(summary).foregroundStyle(.secondary) }
            }
            .frame(minHeight: 44)
        }
    }
}

struct GroupSettingsSubtitleLook: ViewModifier {
    let title: String
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if let subtitle = GroupSettingsLook.subtitle(title: title, light: scheme == .light) {
            content.safeAreaInset(edge: .top, spacing: 0) {
                Text(subtitle)
                    .font(.footnote)
                    .foregroundStyle(ep ? EP.text(.secondary, on: .white) : Color.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, GroupSettingsLook.subtitleHorizontalPadding)
                    .padding(.vertical, 6)
                    .background(ep ? Color.clear : Color(.systemGroupedBackground))
                    .accessibilityIdentifier("group.settings.subtitle")
            }
        } else {
            content
        }
    }
}
