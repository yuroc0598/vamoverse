import SwiftUI
import VamoKit

enum EPIconStyle { case circle, plain }

struct EPIconSlot: View {
    let symbol: String
    var style: EPIconStyle = .circle
    var size: CGFloat = EmeraldPearl.Geometry.iconSlotSize
    var tint: Color = EP.green
    var glyphSize: CGFloat? = nil
    var alignment: Alignment = .center

    var body: some View {
        switch style {
        case .circle:
            let glyph = size * EmeraldPearl.Geometry.iconGlyphFraction
            Image(systemName: symbol)
                .resizable()
                .scaledToFit()
                .frame(width: glyph, height: glyph)
                .foregroundStyle(tint)
                .frame(width: size, height: size)
                .background(Circle().fill(EP.tintMint))
                .accessibilityHidden(true)
        case .plain:
            Image(systemName: symbol)
                .resizable()
                .scaledToFit()
                .fontWeight(.light)
                .frame(width: glyphSize ?? EmeraldPearl.Geometry.plainIconSize, height: glyphSize ?? EmeraldPearl.Geometry.plainIconSize)
                .foregroundStyle(tint)
                .frame(width: size, height: glyphSize ?? EmeraldPearl.Geometry.plainIconSize, alignment: alignment)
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
    var emphasis = false
    var minHeight = EmeraldPearl.Geometry.rowHeight
    var iconGlyph: CGFloat? = nil
    var iconAlignment: Alignment = .center
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: leadingColumn == nil ? 12 : EmeraldPearl.Geometry.avatarColumnGap) {
            if let symbol {
                EPIconSlot(symbol: symbol, style: iconStyle, size: leadingColumn ?? EmeraldPearl.Geometry.iconSlotSize, tint: role == .destructive ? EP.red : (iconStyle == .plain ? EP.iconPlain : EP.green), glyphSize: iconGlyph, alignment: iconAlignment)
            } else if let leadingColumn {
                Color.clear.frame(width: leadingColumn, height: 1).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(emphasis ? .subheadline.weight(.semibold) : .body).foregroundStyle(EP.text(role, on: .white))
                if let subtitle { Text(subtitle).font(.subheadline).foregroundStyle(EP.text(.secondary, on: .white)) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trailing
        }
        .frame(minHeight: minHeight, alignment: .leading)
        .contentShape(Rectangle())
    }
}

extension EPRowLabel where Trailing == EmptyView {
    init(title: String, subtitle: String? = nil, symbol: String? = nil, iconStyle: EPIconStyle = .circle, leadingColumn: CGFloat? = nil, role: EPTextRole = .primary, emphasis: Bool = false, minHeight: CGFloat = EmeraldPearl.Geometry.rowHeight, iconGlyph: CGFloat? = nil, iconAlignment: Alignment = .center) {
        self.init(title: title, subtitle: subtitle, symbol: symbol, iconStyle: iconStyle, leadingColumn: leadingColumn, role: role, emphasis: emphasis, minHeight: minHeight, iconGlyph: iconGlyph, iconAlignment: iconAlignment) { EmptyView() }
    }
}

struct EPChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.bold))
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
    var tracking: CGFloat = 0
    var uppercased: Bool = true

    init(_ title: String, tracking: CGFloat = 0, uppercased: Bool = true) {
        self.title = title
        self.tracking = tracking
        self.uppercased = uppercased
    }

    var body: some View {
        Text(uppercased ? title.uppercased() : title)
            .font(.caption.weight(.semibold))
            .tracking(tracking)
            .foregroundStyle(EP.text(.secondary, on: .white))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            .accessibilityAddTraits(.isHeader)
    }
}

struct EPCardRows: View {
    let rows: [AnyView]

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous)
        VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { EPCardDivider() }
                row.padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
            }
        }
        .background(shape.fill(EP.white))
        .clipShape(shape)
        .overlay(shape.strokeBorder(EP.hairline, lineWidth: EmeraldPearl.Geometry.hairline))
        .padding(.horizontal, EmeraldPearl.Geometry.sheetPadding)
    }
}

struct EPCardHeading: View {
    let title: String
    var first = false

    var body: some View {
        EPSectionHeading(title, tracking: EmeraldPearl.Geometry.headingTracking)
            .padding(.leading, EmeraldPearl.Geometry.cardHeadingInset)
            .padding(.top, first ? EmeraldPearl.Geometry.firstHeadingTop : EmeraldPearl.Geometry.headingTop)
            .padding(.bottom, EmeraldPearl.Geometry.headingBottom)
    }
}

struct EPFormRow<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) { content }
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct EPPrimaryButton: View {
    let title: String
    var identifier: String? = nil
    var buttonHeight: CGFloat? = nil
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.body.weight(.semibold))
                .foregroundStyle(EP.text(.primary, on: .green))
                .frame(maxWidth: .infinity, minHeight: buttonHeight ?? EmeraldPearl.Geometry.cardRowHeight)
                .background(RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous).fill(EP.green))
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .accessibilityIdentifier(identifier ?? "")
    }
}

struct EPCardDivider: View {
    var body: some View {
        Rectangle().fill(EP.hairline).frame(height: EmeraldPearl.Geometry.hairline).accessibilityHidden(true)
    }
}

struct EPGroupedCard<Content: View>: View {
    @ViewBuilder let content: Content
    var inset: CGFloat = EmeraldPearl.Geometry.sheetPadding

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.cardRadius, style: .continuous)
        VStack(spacing: 0) { content }
            .padding(.horizontal, inset)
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
