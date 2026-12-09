import SwiftUI
import VamoKit

struct CalendarWeekStrip: View {
    let date: String
    let today: String
    let hasMarks: (String) -> Bool
    let hop: (Int) -> String?
    let onDate: (String) -> Void

    private let letters = ["S", "M", "T", "W", "T", "F", "S"]

    var body: some View {
        let week = AgendaWeek.dates(of: date)
        HStack(spacing: 2) {
            arrow("chevron.left", label: "Earlier week", target: hop(-7))
            ForEach(Array(week.enumerated()), id: \.element) { index, day in
                let chosen = day == date
                Button { onDate(day) } label: {
                    VStack(spacing: 1) {
                        Text(letters[index]).font(.caption2)
                        Text("\(CivilDate.parse(day)?.day ?? 0)").font(.subheadline.weight(.bold))
                        Text(hasMarks(day) ? "•" : " ").font(.caption2).accessibilityHidden(true)
                    }
                    .foregroundStyle(chosen ? EP.white : EP.ink)
                    .frame(maxWidth: .infinity, minHeight: AgendaLook.target)
                    .background(chosen ? EP.sage : Color.clear, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CalendarAgenda.label(day) + (day == today ? ", today" : ""))
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityIdentifier("calendar.day.strip.\(day)")
            }
            arrow("chevron.right", label: "Later week", target: hop(7))
        }
    }

    @ViewBuilder private func arrow(_ symbol: String, label: String, target: String?) -> some View {
        if let target {
            Button { onDate(target) } label: {
                Image(systemName: symbol).font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.ink)
                    .frame(width: 44, height: 44)
                    .background(EP.white, in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(label)
            .accessibilityIdentifier("calendar.day.\(label.lowercased().replacingOccurrences(of: " ", with: "."))")
        } else {
            Image(systemName: symbol).frame(width: 44, height: 44).opacity(0.3).accessibilityHidden(true)
        }
    }
}
