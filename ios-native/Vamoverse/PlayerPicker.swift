import SwiftUI
import VamoKit

struct PlayerPicker: View {
    let students: [PickedPlayer]
    var recentTitles: [String]? = nil
    var multi = false
    var selected: Set<String> = []
    var identifier = "playerPicker"
    var onPick: (PickedPlayer) -> Void
    var onToggle: ((PickedPlayer) -> Void)? = nil
    var onInvitePhone: ((String) -> Void)? = nil
    var autoFocus = false
    var inSheet = false
    var sheetTitle = "For"
    var showAdd = false
    var addCount = 0
    var onAdd: (() -> Void)? = nil
    var onClose: (() -> Void)? = nil
    var onHeight: ((CGFloat) -> Void)? = nil
    var revealRowsOnFocus = false
    @Environment(SessionStore.self) private var session
    @FocusState private var searchFocused
    @State private var query = ""
    @State private var serverRows: [PickedPlayer] = []
    @State private var loadedTitles: [String] = []
    @State private var searchTicket = 0

    private var titles: [String] { recentTitles ?? loadedTitles }
    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var typing: Bool { !trimmed.isEmpty }
    private var rows: [PickedPlayer] {
        if !typing {
            return PlayerPickerModel.orderedBeforeTyping(students: students, recentTitles: titles)
        }
        return PlayerPickerModel.mergedTyping(students: students, server: serverRows, query: query)
    }
    private var invite: PickedPlayer? {
        guard typing, onInvitePhone != nil else { return nil }
        return PlayerPickerModel.inviteRow(query: query, rows: rows)
    }
    private var chips: [PickedPlayer] {
        let pool = students + serverRows
        return selected.compactMap { key in pool.first { $0.key == key } }
    }

    private func firstName(_ name: String) -> String {
        PlayerPickerModel.firstName(name)
    }

    private var sheetUnits: Int { rows.count + (invite == nil ? 0 : 1) }

    private func reportHeight() {
        onHeight?(PlayerPickerModel.sheetHeight(rowUnits: sheetUnits, chipsVisible: multi && !chips.isEmpty, showAdd: showAdd))
    }

    @ViewBuilder private var rowsBlock: some View {
        VStack(alignment: .leading, spacing: 0) {
        if rows.isEmpty && invite == nil {
            Text(PlayerPickerModel.emptyHint(query: query))
                .font(.footnote)
                .foregroundStyle(SagePaint.secondaryText)
                .padding(.leading, inSheet ? 28 : 0)
                .accessibilityIdentifier(identifier + ".empty")
        }
        ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
            rowButton(row)
            if index < rows.count - 1 {
                Rectangle().fill(EP.hairline).frame(height: 1)
            }
        }
        if let invite {
            inviteButton(invite)
        }
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            if inSheet {
                EPModalTitleBand(title: sheetTitle, close: onClose)
            }
            VStack(alignment: .leading, spacing: 8) {
            if multi && !chips.isEmpty {
                FindFlow(spacing: 6) {
                    ForEach(chips) { chip in
                        chipView(chip)
                    }
                }
                .padding(.vertical, 8)
                .padding(.leading, inSheet ? 12 : 0)
            }
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.subheadline)
                    .foregroundStyle(EP.text(.secondary, on: .white))
                    .accessibilityHidden(true)
                TextField("", text: $query, prompt: Text(PlayerPickerModel.searchPlaceholder).foregroundStyle(Color(ep: EmeraldPearl.placeholder(on: .white))))
                    .foregroundStyle(EP.text(.primary, on: .white))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { searchFocused = false }
            }
            .padding(.horizontal, inSheet ? 1 : 12)
            .frame(height: inSheet ? 44 : 50)
            .background(Color.white)
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(inSheet ? EP.sage : EP.line, lineWidth: 1))
            .contentShape(Rectangle())
            .focused($searchFocused)
            .onTapGesture { searchFocused = true }
            .accessibilityIdentifier(identifier + ".search")
            if inSheet {
                ScrollView { rowsBlock }
                    .padding(.horizontal, inSheet ? -16 : 0)
            } else if !revealRowsOnFocus || searchFocused || typing {
                rowsBlock
            }
            if showAdd {
                Button { onAdd?() } label: {
                    Text("Add \(addCount)").frame(maxWidth: .infinity, minHeight: 42)
                }
                .buttonStyle(EPButtonStyle(role: .primary, minHeight: 46))
                .disabled(addCount == 0)
                .padding(.top, 8)
                .padding(.horizontal, inSheet ? 1 : 4)
                .accessibilityIdentifier(identifier + ".add")
            }
            }
            .padding(.horizontal, inSheet ? 16 : 0)
        }
        .task { await loadTitles() }
        .onAppear {
            if autoFocus { searchFocused = true }
            reportHeight()
        }
        .onChange(of: query) { _, _ in kickSearch(); reportHeight() }
        .onChange(of: serverRows) { _, _ in reportHeight() }
        .dismissKeyboardOnTapOutside()
        .onChange(of: selected) { _, _ in reportHeight() }
    }

    private func chipView(_ chip: PickedPlayer) -> some View {
        HStack(spacing: 4) {
            Text(firstName(chip.name))
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.primary)
            Button {
                if let toggle = onToggle {
                    toggle(chip)
                }
            } label: {
                Text("×")
                    .font(.system(size: 16))
                    .foregroundStyle(EP.green)
                    .frame(width: 24, height: 24)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier + ".chipRemove." + chip.name)
        }
        .padding(.leading, 10)
        .padding(.trailing, 4)
        .frame(height: 32)
        .background(EP.tintMint, in: Capsule())
        .accessibilityIdentifier(identifier + ".chip." + chip.name)
    }

    private func rowButton(_ row: PickedPlayer) -> some View {
        Button {
            if multi {
                if let toggle = onToggle {
                    toggle(row)
                } else {
                    onPick(row)
                }
            } else {
                onPick(row)
            }
        } label: {
            HStack(spacing: 12) {
                Avatar(name: row.name, photoUrl: row.photoUrl, size: 36).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 0) {
                        Text(row.name)
                            .font(.system(size: 15.5, weight: .bold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        if row.isStudent {
                            Text(PlayerPickerModel.studentTag)
                                .font(.system(size: 11.5, weight: .bold))
                                .foregroundStyle(EP.green)
                                .padding(.horizontal, 8)
                                .padding(.vertical, 2)
                                .background(EP.tintMint, in: Capsule())
                                .padding(.leading, 6)
                        }
                    }
                    if let sub = row.subtitle, !sub.isEmpty {
                        Text(sub)
                            .font(.system(size: 13))
                            .foregroundStyle(SagePaint.secondaryText)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                if multi {
                    let on = PlayerPickerModel.isSelectedRow(selectedRows: chips, row: row)
                    ZStack {
                        Circle()
                            .strokeBorder(EP.sage, lineWidth: 1.5)
                            .frame(width: 20, height: 20)
                        if on {
                            Circle()
                                .fill(EP.green)
                                .frame(width: 20, height: 20)
                            Text("✓")
                                .font(.system(size: 12, weight: .bold))
                                .foregroundStyle(Color.white)
                        }
                    }
                    .accessibilityHidden(true)
                }
            }
            .frame(height: 56)
            .padding(.leading, inSheet ? 28 : 0)
            .padding(.trailing, inSheet ? 16 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier + ".row." + row.name)
    }

    private func inviteButton(_ row: PickedPlayer) -> some View {
        Button {
            onInvitePhone?(row.key.replacingOccurrences(of: "phone:", with: ""))
        } label: {
            HStack(spacing: 12) {
                ZStack {
                    Circle()
                        .fill(EP.tintMint)
                        .frame(width: 36, height: 36)
                    Image(systemName: "message")
                        .font(.system(size: 18))
                        .foregroundStyle(EP.green)
                }
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(PlayerPickerModel.inviteTitlePrefix + row.name)
                        .font(.system(size: 15.5, weight: .bold))
                        .foregroundStyle(.primary)
                    if let sub = row.subtitle {
                        Text(sub)
                            .font(.system(size: 13))
                            .foregroundStyle(SagePaint.secondaryText)
                    }
                }
                Spacer(minLength: 8)
            }
            .frame(minHeight: 40)
            .padding(.leading, inSheet ? 28 : 0)
            .padding(.trailing, inSheet ? 16 : 0)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier + ".invite")
    }

    private func loadTitles() async {
        guard recentTitles == nil else { return }
        do throws(APIError) {
            let threads: [MessageThread] = try await session.api.allPages(.listThreads, NoInput())
            loadedTitles = threads.map(\.title)
        } catch {
            loadedTitles = []
        }
    }

    private func kickSearch() {
        searchTicket += 1
        let ticket = searchTicket
        let q = trimmed
        guard !q.isEmpty else {
            serverRows = []
            return
        }
        Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard ticket == searchTicket else { return }
            do throws(APIError) {
                let result: PlayersSearchResult = try await session.api.run(.searchPeople, PlayersSearchInput(query: String(q.prefix(80))))
                guard ticket == searchTicket else { return }
                serverRows = PlayerPickerModel.withoutOwn(result.results.map(PickedPlayer.init(result:)), userId: session.account?.userId)
            } catch {
                if ticket == searchTicket {
                    serverRows = []
                }
            }
        }
    }
}

struct PlayerPickerField: View {
    let title: String
    let placeholder: String
    var text: String = ""
    var chips: [PickedPlayer] = []
    var onRemoveChip: ((PickedPlayer) -> Void)? = nil
    let students: [PickedPlayer]
    var recentTitles: [String]? = nil
    var multi = false
    var selected: Set<String> = []
    var identifier = "playerPicker"
    var onPick: (PickedPlayer) -> Void
    var onToggle: ((PickedPlayer) -> Void)? = nil
    var onInvitePhone: ((String) -> Void)? = nil
    var onAdd: (() -> Void)? = nil
    @State private var open = false
    @State private var sheetHeight: CGFloat = 480

    private var fieldChips: (show: [PickedPlayer], overflow: Int) {
        PlayerPickerModel.fieldChips(chips)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.subheadline).foregroundStyle(EP.ink)
            Button { open = true } label: {
                EPFieldBox {
                    HStack(spacing: 8) {
                        if fieldChips.show.isEmpty && text.isEmpty {
                            Text(placeholder)
                                .foregroundStyle(SagePaint.secondaryText)
                                .lineLimit(1)
                        } else {
                            ForEach(fieldChips.show) { chip in
                                HStack(spacing: 4) {
                                    Text(PlayerPickerModel.firstName(chip.name))
                                        .font(.system(size: 14, weight: .semibold))
                                        .foregroundStyle(.primary)
                                    Button {
                                        onRemoveChip?(chip)
                                    } label: {
                                        Text("×")
                                            .font(.system(size: 16))
                                            .foregroundStyle(EP.green)
                                            .frame(width: 24, height: 24)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityIdentifier(identifier + ".fieldChipRemove." + chip.name)
                                }
                                .padding(.leading, 10)
                                .padding(.trailing, 4)
                                .frame(height: 32)
                                .background(EP.tintMint, in: Capsule())
                                .accessibilityIdentifier(identifier + ".fieldChip." + chip.name)
                            }
                            if fieldChips.overflow > 0 {
                                Text("+\(fieldChips.overflow)")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(EP.ink)
                                    .padding(.horizontal, 10)
                                    .frame(height: 32)
                                    .background(EP.white)
                                    .overlay(Capsule().strokeBorder(EP.hairline, lineWidth: 1))
                                    .accessibilityIdentifier(identifier + ".fieldOverflow")
                            }
                            if !text.isEmpty {
                                Text(text)
                                    .foregroundStyle(.primary)
                                    .lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier(identifier)
        }
        .sheet(isPresented: $open) {
            PlayerPicker(students: students, recentTitles: recentTitles, multi: multi, selected: selected,
                         identifier: identifier, onPick: { pick in onPick(pick); open = false },
                         onToggle: onToggle, onInvitePhone: onInvitePhone == nil ? nil : { digits in onInvitePhone?(digits); open = false },
                         autoFocus: false, inSheet: true, showAdd: multi, addCount: selected.count,
                         onAdd: { onAdd?(); open = false }, onClose: { open = false },
                         onHeight: { sheetHeight = $0 })
                .epSheetPresentation(height: sheetHeight)
        }
    }
}
