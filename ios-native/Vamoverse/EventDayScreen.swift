import SwiftUI
import VamoKit

struct EventDayScreen: View {
    let eventId: String
    let dayId: String
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @State private var skills: [String] = []
    @State private var note = ""
    @State private var busy = false
    @State private var told = false
    @State private var dirty = false

    static let noteMax = 120
    static let textMax = 160

    var body: some View {
        Loaded(load: { () async throws(APIError) in try await session.api.run(.getEvent, EventIdInput(eventId: eventId)) }) { page, _ in
            if let day = page.days.first(where: { $0.id == dayId }) {
                dayBody(page: page, day: day)
                    .task(id: day.id) {
                        if !dirty {
                            skills = day.planSkills ?? []
                            note = day.planNote ?? ""
                        }
                    }
            } else {
                Text("This day is no longer available.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventday.missing")
            }
        }
        .navigationTitle("Day plan")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func dayBody(page: EventPublic, day: EventDayView) -> some View {
        let e = page.event
        let coach = page.viewer.isHost && day.status != "cancelled"
        return Form {
            Section {
                Text(VamoFormat.sessionRange(start: day.startsAt, end: day.endsAt, timeZone: e.timezone))
                    .font(.subheadline)
                    .accessibilityIdentifier("eventday.range")
                if day.status == "cancelled" {
                    StatusBadge(text: "Cancelled", variant: "error")
                    if let line = day.cancelledLine {
                        Text(line).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                            .accessibilityIdentifier("eventday.cancelReason")
                    }
                }
            }
            if coach {
                Section(header: SageHeader("DAY PLAN")) {
                    AgendaFlow(spacing: 6) {
                        ForEach(LessonDetail.skills, id: \.self) { skill in
                            planChip(skill, on: skills.contains(skill), day: day)
                        }
                    }
                    FormField("Note (optional)", text: $note, prompt: "Anything else for the day", identifier: "dayplan.note")
                        .onChange(of: note) { _, next in
                            if next.count > Self.noteMax { note = String(next.prefix(Self.noteMax)) }
                        }
                        .onSubmit { Task { await post(day: day) } }
                    Text("\(remaining) characters left").font(.caption).foregroundStyle(SagePaint.secondaryText)
                        .accessibilityIdentifier("dayplan.counter")
                }
            } else if let plan = day.plan, !plan.isEmpty {
                Section(header: SageHeader("DAY PLAN")) {
                    if let saved = day.planSkills, !saved.isEmpty {
                        AgendaFlow(spacing: 6) {
                            ForEach(saved, id: \.self) { skill in
                                Text(LessonDetail.skillLabel(skill)).font(.system(size: 14, weight: .bold))
                                    .foregroundStyle(EP.ink)
                                    .padding(.horizontal, 12)
                                    .frame(minHeight: 44)
                                    .background(EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(EP.hairline, lineWidth: 1))
                            }
                        }
                    }
                    Text(plan).font(.subheadline)
                        .accessibilityIdentifier("eventday.plan")
                }
            }
        }
    }

    private var skillsText: String { skills.joined(separator: ", ") }

    private var remaining: Int {
        Self.textMax - skillsText.count - (note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0 : 2) - note.count
    }

    private func planChip(_ skill: String, on: Bool, day: EventDayView) -> some View {
        Button {
            skills = LessonDetail.toggled(skill, in: skills)
            dirty = true
            Task { await post(day: day) }
        } label: {
            Text(LessonDetail.skillLabel(skill)).font(.system(size: 14, weight: .bold))
                .foregroundStyle(on ? EP.white : EP.ink)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(on ? EP.green : EP.white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(on ? EP.green : EP.hairline, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("dayplan.skill.\(skill)")
    }

    private func post(day: EventDayView) async {
        busy = true
        defer { busy = false }
        dirty = true
        let clean = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard await perform(session, toasts, { () async throws(APIError) in
            try await session.api.run(.postDayPlan, PostDayPlanInput(eventId: eventId, dayId: day.id, skills: skills, note: clean.isEmpty ? nil : clean))
        }) != nil else { return }
        if !told { told = true; toasts.success("Saved. Families see it on this day.") }
    }
}
