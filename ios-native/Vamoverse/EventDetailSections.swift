import SwiftUI
import VamoKit

struct EventPlanSection: View {
    let plan: String?

    var body: some View {
        Section {
            if let plan, !plan.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                Text(plan).font(.subheadline)
                    .accessibilityIdentifier("eventDetails.plan")
            } else {
                Text("No plan posted yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventDetails.planEmpty")
            }
        } header: { SageHeader("Plan") }
    }
}

struct EventAnnouncementsSection: View {
    let items: [AnnouncementRecord]
    let timeZone: String
    var onAnnounce: () -> Void = {}

    var body: some View {
        Section {
            if items.isEmpty {
                Text("No announcements yet.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventDetails.announcementsEmpty")
            } else {
                ForEach(items) { record in
                    HStack(alignment: .top, spacing: 10) {
                        RecordAvatar(author: record.author, size: 32)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(record.text).font(.subheadline.weight(.semibold))
                            Text(GroupDetailsCopy.announcementLine(when: VamoFormat.dateTime(record.sentAt, timeZone: timeZone), pinned: record.pinned))
                                .font(.caption).foregroundStyle(SagePaint.secondaryText)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("eventDetails.announcement.\(record.id)")
                }
            }
        } header: {
            HStack {
                SageHeader("Announcements")
                Spacer(minLength: 8)
                Button("Announce") { onAnnounce() }
                    .font(.subheadline.weight(.semibold))
                    .accessibilityIdentifier("eventDetails.announce")
            }
        }
    }
}

struct EventPhotosSection: View {
    let photos: [EventPhoto]

    private let columns = [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())]

    var body: some View {
        Section {
            if photos.isEmpty {
                Text("No shared photos.").font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                    .accessibilityIdentifier("eventDetails.photosEmpty")
            } else {
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(photos) { photo in
                        VStack(alignment: .leading, spacing: 2) {
                            EventPhotoThumb(photo: photo)
                            if let caption = photo.caption {
                                Text(caption).font(.caption).foregroundStyle(SagePaint.secondaryText)
                            }
                        }
                        .accessibilityIdentifier("eventDetails.photo.\(photo.id)")
                    }
                }
            }
        } header: { SageHeader("Photos") }
    }
}

private struct EventPhotoThumb: View {
    let photo: EventPhoto
    @Environment(SessionStore.self) private var session

    private var url: URL? { photo.imageUrl.flatMap { URL(string: $0, relativeTo: session.api.baseURL)?.absoluteURL } }

    var body: some View {
        Group {
            if let url {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Rectangle().fill(CalendarPalette.tint)
                }
            } else {
                Rectangle().fill(CalendarPalette.tint)
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, minHeight: 96)
        .aspectRatio(1, contentMode: .fill)
        .clipped()
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityLabel(photo.caption ?? "Event photo")
    }
}
