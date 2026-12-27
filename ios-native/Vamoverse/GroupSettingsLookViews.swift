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
    var detail: String? = nil

    var body: some View {
        HStack(spacing: GroupSettingsLook.rowGap) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                if let detail {
                    Text(detail).font(.footnote).foregroundStyle(SagePaint.secondaryText)
                }
            }
            Spacer()
            if selected {
                Image(systemName: "checkmark").foregroundStyle(EP.ink).accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

struct GroupChoiceRowLook: ViewModifier {
    let selected: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.epActive) private var ep

    func body(content: Content) -> some View {
        if ep {
            content.epRow().listRowBackground(
                selected
                    ? AnyView(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous)
                        .fill(EP.tintMint)
                        .overlay(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.controlRadius, style: .continuous).strokeBorder(EP.green, lineWidth: EmeraldPearl.Geometry.hairline))
                        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding / 2))
                    : AnyView(Color.clear)
            )
        } else if scheme == .light {
            content
                .listRowInsets(EdgeInsets(top: 0, leading: 17, bottom: 0, trailing: 17))
                .listRowBackground(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(EP.white)
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                        .padding(.horizontal, 17)
                )
                .listRowSeparator(.hidden)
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
                if let summary { Text(summary).foregroundStyle(SagePaint.secondaryText) }
            }
            .frame(minHeight: 44)
        }
    }
}

struct GroupSettingsShell<Content: View>: View {
    let title: String
    let groupTitle: String?
    @ViewBuilder let content: Content

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if let groupTitle, let subtitle = GroupSettingsLook.subtitle(title: groupTitle, light: true) {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: title, back: { dismiss() }, subtitle: subtitle)
            }) { content }
            .toolbar(.hidden, for: .navigationBar)
        } else {
            EPPageScreen(title: nil, header: {
                EPPageHeader(title: title, back: { dismiss() })
            }) { content }
            .toolbar(.hidden, for: .navigationBar)
        }
    }
}
