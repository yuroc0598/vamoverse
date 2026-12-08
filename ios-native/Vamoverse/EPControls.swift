import SwiftUI
import VamoKit

enum EPIconStyle { case circle, plain }

struct EPIconSlot: View {
    let symbol: String
    var style: EPIconStyle = .circle
    var size: CGFloat = EmeraldPearl.Geometry.iconSlotSize

    var body: some View {
        switch style {
        case .circle:
            let glyph = size * EmeraldPearl.Geometry.iconGlyphFraction
            Image(systemName: symbol)
                .resizable()
                .scaledToFit()
                .frame(width: glyph, height: glyph)
                .foregroundStyle(EP.green)
                .frame(width: size, height: size)
                .background(Circle().fill(EP.tintMint))
                .accessibilityHidden(true)
        case .plain:
            Image(systemName: symbol)
                .resizable()
                .scaledToFit()
                .frame(width: EmeraldPearl.Geometry.plainIconSize, height: EmeraldPearl.Geometry.plainIconSize)
                .foregroundStyle(EP.green)
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        }
    }
}

struct EPRowLabel<Trailing: View>: View {
    let title: String
    var subtitle: String? = nil
    var symbol: String? = nil
    var iconStyle: EPIconStyle = .circle
    var leadingColumn: CGFloat? = nil
    var role: EPTextRole = .primary
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: leadingColumn == nil ? 12 : EmeraldPearl.Geometry.avatarColumnGap) {
            if let symbol {
                EPIconSlot(symbol: symbol, style: iconStyle).frame(width: leadingColumn ?? EmeraldPearl.Geometry.iconSlotSize)
            } else if let leadingColumn {
                Color.clear.frame(width: leadingColumn, height: 1).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(EP.text(role, on: .white))
                if let subtitle { Text(subtitle).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white)) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .frame(minHeight: EmeraldPearl.Geometry.rowHeight, alignment: .leading)
        .contentShape(Rectangle())
    }
}

extension EPRowLabel where Trailing == EmptyView {
    init(title: String, subtitle: String? = nil, symbol: String? = nil, iconStyle: EPIconStyle = .circle, leadingColumn: CGFloat? = nil, role: EPTextRole = .primary) {
        self.init(title: title, subtitle: subtitle, symbol: symbol, iconStyle: iconStyle, leadingColumn: leadingColumn, role: role) { EmptyView() }
    }
}

struct EPChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(EP.text(.secondary, on: .white))
            .accessibilityHidden(true)
    }
}

struct EPNavRow: View {
    let link: AppLink
    let title: String
    var subtitle: String? = nil
    var symbol: String? = nil
    var leadingColumn: CGFloat? = nil
    var role: EPTextRole = .primary
    var identifier: String? = nil

    var body: some View {
        NavigationLink(value: link) { EPRowLabel(title: title, subtitle: subtitle, symbol: symbol, leadingColumn: leadingColumn, role: role) }
            .accessibilityIdentifier(identifier ?? "")
            .epRow()
    }
}

struct EPSectionHeading: View {
    let title: String

    init(_ title: String) { self.title = title }

    var body: some View {
        Text(title.uppercased())
            .font(.caption.weight(.semibold))
            .foregroundStyle(EP.text(.secondary, on: .white))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .accessibilityAddTraits(.isHeader)
    }
}

struct EPCardDivider: View {
    var body: some View {
        Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true)
    }
}

struct EPGroupedCard<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous)
        VStack(spacing: 0) { content }
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .background(shape.fill(EP.white))
            .clipShape(shape)
            .overlay(shape.strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
    }
}

struct EPActionItem: Identifiable {
    let id: String
    let title: String
    var symbol: String? = nil
    var role: ButtonRole? = nil
    let identifier: String
    let perform: () -> Void
}

struct EPSingleAction: View {
    let label: String
    let symbol: String
    let identifier: String
    var framed = false
    var directIdentifier: String? = nil
    let items: [EPActionItem]

    @ViewBuilder private var glyph: some View {
        let size = EmeraldPearl.Geometry.actionTarget
        Image(systemName: symbol)
            .font(.body.weight(.semibold))
            .foregroundStyle(framed ? EP.green : EP.text(.primary, on: .green))
            .frame(width: size, height: size)
            .background { if framed { Circle().fill(EP.white) } }
            .contentShape(Rectangle())
    }

    var body: some View {
        switch EPActionMode.of(count: items.count) {
        case .hidden:
            EmptyView()
        case .direct:
            Button { items[0].perform() } label: { glyph }
                .buttonStyle(.plain)
                .accessibilityLabel(label)
                .accessibilityIdentifier(directIdentifier ?? identifier)
        case .menu:
            Menu {
                ForEach(items) { item in
                    Button(role: item.role) { item.perform() } label: {
                        if let symbol = item.symbol { Label(item.title, systemImage: symbol) } else { Text(item.title) }
                    }
                    .accessibilityIdentifier(item.identifier)
                }
            } label: { glyph }
            .accessibilityLabel(label)
            .accessibilityIdentifier(identifier)
        }
    }
}
