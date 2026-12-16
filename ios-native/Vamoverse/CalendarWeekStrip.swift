import SwiftUI
import VamoKit

struct CalendarWeekStrip: View {
    let date: String
    let today: String
    let hasMarks: (String) -> Bool
    let hop: (Int) -> String?
    let onDate: (String) -> Void

    private let letters = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    var body: some View {
        let week = AgendaWeek.dates(of: date)
        HStack(spacing: 2) {
            ForEach(Array(week.enumerated()), id: \.element) { index, day in
                let chosen = day == date
                Button { onDate(day) } label: {
                    VStack(spacing: 1) {
                        VStack(spacing: 1) {
                            Text(letters[index]).font(.caption2).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                            Text("\(CivilDate.parse(day)?.day ?? 0)").font(.subheadline.weight(.bold))
                        }
                        .foregroundStyle(chosen ? EP.white : EP.ink)
                        .padding(.horizontal, 6)
                        .frame(width: 44, height: 34)
                        .background(chosen ? EP.green : Color.clear, in: RoundedRectangle(cornerRadius: EmeraldPearl.Geometry.chipRadius, style: .continuous))
                        Text(hasMarks(day) ? "•" : " ").font(.system(size: 8)).accessibilityHidden(true)
                            .foregroundStyle(EP.ink)
                    }
                    .frame(maxWidth: .infinity, minHeight: AgendaLook.target)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(CalendarAgenda.label(day) + (day == today ? ", today" : ""))
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityIdentifier("calendar.day.strip.\(day)")
            }
        }
    }
}
