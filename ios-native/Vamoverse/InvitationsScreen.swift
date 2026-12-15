import SwiftUI
import VamoKit

struct InvitationsScreen: View {
    let model: RequestsModel
    var onBack: (() -> Void)? = nil
    @Environment(SessionStore.self) private var session
    @Environment(Toasts.self) private var toasts
    @Environment(Navigator.self) private var navigator
    @State private var selected: String?

    var body: some View {
        EPPageScreen(title: nil, header: {
            EPPageHeader(title: InvitationsCopy.title, back: { if let onBack { onBack() } else { navigator.pop() } })
        }) {
            Group {
                if !model.loaded {
                    if let failure = model.loadFailure {
                        ContentUnavailableView {
                            Label("Something went wrong", systemImage: "exclamationmark.triangle")
                        } description: {
                            Text(failure)
                        } actions: {
                            Button("Try again") { Task { await model.load(session) } }.buttonStyle(.borderedProminent)
                        }
                    } else {
                        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                } else {
                    list
                }
            }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $selected) { id in RequestDetailScreen(model: model, requestId: id).sagePush() }
            .onChange(of: model.board.incoming.map(\.requestId)) { _, ids in
                if let id = selected, !ids.contains(id), !model.board.wasAnsweredHere(id) { selected = nil }
            }
            .task { await model.load(session) }
            .onDisappear { model.checkPresence(session) }
        }
    }

    private var list: some View {
        let pending = model.board.incoming
        let past = model.board.past
        return List {
            if pending.isEmpty && past.isEmpty {
                VStack(spacing: 8) {
                    Image(systemName: "envelope")
                        .font(.system(size: 34, weight: .light))
                        .foregroundStyle(EP.green)
                        .accessibilityHidden(true)
                    Text(InvitationsCopy.empty)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(EP.ink)
                    Text(InvitationsCopy.emptyHint)
                        .font(.system(size: 17))
                        .foregroundStyle(EP.ink)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .listRowSeparator(.hidden)
                .accessibilityIdentifier("invitations.empty")
            } else {
                Section(header: InvitationsSectionHeader(title: InvitationsCopy.pending)) {
                    if pending.isEmpty {
                        Text(InvitationsCopy.noPending).foregroundStyle(SagePaint.secondaryText)
                            .listRowSeparator(.hidden).accessibilityIdentifier("invitations.noPending")
                    }
                    ForEach(pending) { request in
                        InvitationSwipeRow(deleteId: "invitations.delete.\(request.requestId)") { model.hide(request.requestId, session: session, toasts: toasts) } content: {                            HStack(alignment: .center, spacing: 12) {
                                Button { selected = request.requestId } label: {
                                    HStack(alignment: .top, spacing: 12) {
                                        Avatar(name: request.person.name, photoUrl: request.person.photoUrl, size: 44)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(request.person.name).fontWeight(.medium).foregroundStyle(.primary).lineLimit(1)
                                            if let note = request.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(SagePaint.secondaryText).lineLimit(2) }
                                            else { Text(RequestsList.detail(request.person)).font(.subheadline).foregroundStyle(SagePaint.secondaryText) }
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .frame(minHeight: 64).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("invitations.row.\(request.requestId)")
                                HStack(spacing: 24) {
                                    Button { model.answer(.accept, request.requestId, session: session, toasts: toasts) } label: {
                                        Text(RequestsCopy.accept).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                                    }
                                        .chatRequestButton(primary: true).frame(minWidth: 78).frame(minHeight: 44)
                                        .fixedSize(horizontal: true, vertical: false)
                                        .disabled(model.board.isBusy(request.requestId)).accessibilityIdentifier("invitations.accept.\(request.requestId)")
                                    Button { model.answer(.decline, request.requestId, session: session, toasts: toasts) } label: {
                                        Text(RequestsCopy.decline).lineLimit(1).fixedSize(horizontal: true, vertical: false)
                                    }
                                        .chatRequestButton(primary: false).frame(minWidth: 81).frame(minHeight: 44)
                                        .fixedSize(horizontal: true, vertical: false)
                                        .disabled(model.board.isBusy(request.requestId)).accessibilityIdentifier("invitations.decline.\(request.requestId)")
                                }
                                .controlSize(.small)
                                .fixedSize(horizontal: true, vertical: false)
                                .layoutPriority(1)
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                    }
                }
                if !past.isEmpty {
                    Section(header: InvitationsSectionHeader(title: InvitationsCopy.past)) {
                        ForEach(past) { invitation in
                            InvitationSwipeRow(deleteId: "invitations.delete.\(invitation.requestId)") { model.hide(invitation.requestId, session: session, toasts: toasts) } content: {
                                HStack(alignment: .center, spacing: 12) {
                                    Avatar(name: invitation.person.name, photoUrl: invitation.person.photoUrl, size: 44)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(invitation.person.name).fontWeight(.medium).foregroundStyle(.primary).lineLimit(1)
                                        if let note = invitation.note, !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(SagePaint.secondaryText).lineLimit(2) }
                                    }
                                    Spacer(minLength: 0)
                                    VStack(alignment: .trailing, spacing: 2) {
                                        Text(invitation.status.capitalized).font(.subheadline.weight(.medium)).foregroundStyle(.primary)
                                        Text(Self.decidedText(invitation.decidedAt)).font(.subheadline).foregroundStyle(SagePaint.secondaryText)
                                    }
                                }
                                .frame(minHeight: 64)
                                .accessibilityElement(children: .combine)
                                .accessibilityIdentifier("invitations.past.\(invitation.requestId)")
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                    }
                }
            }
        }
        .listStyle(.plain)
        .refreshable { await model.load(session, quiet: true) }
    }

    private static func decidedText(_ date: Date) -> String {
        if Calendar.current.isDateInToday(date) { return "Today" }
        let formatter = DateFormatter()
        formatter.setLocalizedDateFormatFromTemplate("MMMd")
        return formatter.string(from: date)
    }
}

private enum InvitationDeleteMetrics {
    static let width: CGFloat = 87
    static let height: CGFloat = 77
    static let margin: CGFloat = 18
    static var openX: CGFloat { -(width + margin) }
}

private struct InvitationSwipeRow<Content: View>: View {
    let deleteId: String
    let onDelete: () -> Void
    @ViewBuilder let content: Content
    @State private var offset: CGFloat = 0
    @State private var dragging = false
    @State private var startX: CGFloat = 0

    var body: some View {
        ZStack(alignment: .trailing) {
            Button { onDelete() } label: {
                Text("Delete")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(EP.ink)
                    .frame(width: InvitationDeleteMetrics.width, height: InvitationDeleteMetrics.height)
                    .background(SagePaint.destructive)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.trailing, InvitationDeleteMetrics.margin)
                .opacity(offset == 0 ? 0 : 1)
                .accessibilityIdentifier(deleteId)
            content
                .background(EP.white)
                .padding(.leading, 17).padding(.trailing, 18)
                .offset(x: offset)
                .gesture(
                    DragGesture(minimumDistance: 10)
                        .onChanged { g in
                            if !dragging { dragging = true; startX = offset }
                            offset = min(24, max(InvitationDeleteMetrics.openX - 24, startX + g.translation.width))
                        }
                        .onEnded { g in
                            dragging = false
                            let landed = startX + g.translation.width
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                offset = landed < InvitationDeleteMetrics.openX / 2 ? InvitationDeleteMetrics.openX : 0
                            }
                        }
                )
        }
    }
}

private struct InvitationsSectionHeader: View {    let title: String

    var body: some View {
        Text(title.uppercased()).font(.footnote.weight(.semibold)).foregroundStyle(.primary)
    }
}
