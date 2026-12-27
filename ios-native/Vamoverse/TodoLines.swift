import SwiftUI
import VamoKit

enum TodoLinePaint {
    static let dueInk = Color(hex: 0x8A3412)
    static let dueFill = Color(hex: 0xFBE9E2)
    static let dueCalmInk = Color(hex: 0x3C4448)
    static let dueCalmFill = Color(hex: 0xEEF1F0)
    static let leafYellow = Color(hex: 0xFFE9B0)
    static let iPaidFill = Color(hex: 0xE8F1EC)
    static let iPaidInk = Color(hex: 0x335746)
}

struct TodoDayLeaf: View {
    let days: [TodoThread.TodoDay]?
    let sessionKind: String?
    let fallback: Date?
    let yellow: Bool
    let timeZone: TimeZone
    let idSuffix: String
    var firstOnly = false

    var body: some View {
        if let pair = TodoLineFormat.leaf(days: days, fallback: fallback, now: Date(), timeZone: timeZone, firstOnly: firstOnly) {
            let multi = !firstOnly && (days ?? []).count > 1
            let colors = KindStyle.typeFillInk(sessionKind ?? "")
            VStack(spacing: 0) {
                Text(pair.top).font(.system(size: multi ? 11 : 12, weight: .semibold))
                if !pair.bottom.isEmpty {
                    Text(pair.bottom).font(.system(size: multi ? 14 : 17, weight: .bold))
                }
            }
            .foregroundStyle(yellow ? EP.ink : (colors?.ink ?? EP.ink))
            .frame(width: 48, height: 50)
            .background(yellow ? TodoLinePaint.leafYellow : (colors?.fill ?? EP.white), in: RoundedRectangle(cornerRadius: 12))
            .accessibilityIdentifier("todo.leaf.\(idSuffix)")
        }
    }
}

struct TodoTagLabel: View {
    let text: String
    let itemId: String
    var grey: Bool = false
    var suffix: String = ""

    var body: some View {
        Text(text).font(.system(size: 12, weight: .semibold))
            .foregroundStyle(grey ? TodoLinePaint.dueCalmInk : TodoLinePaint.dueInk)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(grey ? TodoLinePaint.dueCalmFill : TodoLinePaint.dueFill, in: Capsule())
            .accessibilityIdentifier("todo.tag.\(itemId)\(suffix)")
    }
}

struct TodoDueCapsule: View {
    let dueAt: Date
    let isDueSoon: Bool
    let kind: String
    let timeZone: TimeZone
    let itemId: String
    var dueKind: String? = nil
    var held: Bool? = nil

    var body: some View {
        let hot = isDueSoon || TodoLineFormat.urgent(dueAt: dueAt, now: Date(), dueSoon: isDueSoon)
        HStack(spacing: 4) {
            Image(systemName: "clock").font(.system(size: 12, weight: .semibold))
            Text(TodoLineFormat.dueText(dueAt: dueAt, now: Date(), timeZone: timeZone, kind: kind, dueKind: dueKind, held: held)).font(.system(size: 12, weight: .semibold))
        }
        .foregroundStyle(hot ? TodoLinePaint.dueInk : TodoLinePaint.dueCalmInk)
        .padding(.horizontal, 8).padding(.vertical, 3)
        .background(hot ? TodoLinePaint.dueFill : TodoLinePaint.dueCalmFill, in: Capsule())
        .accessibilityIdentifier("todo.due.\(itemId)")
    }
}

struct TodoBillRow: View {
    let item: TodoThread.Item
    let reload: @MainActor () async -> Void
    @Environment(SessionStore.self) private var session
    @Environment(Navigator.self) private var navigator

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                navigator.open(AppLink.todoItem(id: item.id), isProvider: session.account?.isProvider ?? false)
            } label: {
                HStack(alignment: .top, spacing: 12) {
                    TodoDayLeaf(days: item.days, sessionKind: item.sessionKind, fallback: nil, yellow: false, timeZone: zone, idSuffix: item.id)
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .top, spacing: 8) {
                            Text(item.title).font(.system(size: 16, weight: .bold)).epText(.primary)
                            Spacer(minLength: 8)
                            if let amount = item.amount?.text, !amount.isEmpty {
                                Text(amount).font(.system(size: 15, weight: .semibold)).epText(.primary).lineLimit(1)
                                    .accessibilityIdentifier("todo.amount.\(item.id)")
                            }
                        }
                        if let dueAt = item.dueAt, !item.isDone {
                            TodoDueCapsule(dueAt: dueAt, isDueSoon: item.isDueSoon, kind: item.kind, timeZone: zone, itemId: item.id, dueKind: item.dueKind, held: item.held)
                        }
                        if let payee = item.payee, !payee.name.isEmpty {
                            HStack(spacing: 6) {
                                Avatar(name: payee.name, photoUrl: payee.photoUrl, size: 20)
                                Text("to \(payee.name)").font(.system(size: 14)).epText(.secondary).lineLimit(1)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todo.row.\(item.id)")
            if !item.isDone {
                TodoThreadActionLine(item: item, reload: reload, fillSecondary: true)
                    .padding(.top, 8)
                    .padding(.leading, 60)
            } else {
                Text(item.outcome ?? "").font(.system(size: 13)).epText(.secondary).padding(.top, 4)
                    .accessibilityIdentifier("todo.outcome.\(item.id)")
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var zone: TimeZone { TimeZone(identifier: defaultTimeZone) ?? .current }
}
