import SwiftUI
import VamoKit

struct InviteKidsChooser: View {
    let kids: [PeerChild]
    let onPick: ([String]) -> Void
    @State private var query = ""
    @State private var selection = Set<String>()
    @FocusState private var searchFocused: Bool

    private var visible: [PeerChild] {
        InviteKidPickerFilter.visibleKids(kids, query: query)
    }

    private var picked: [String] {
        InviteKidPickerSelection.orderedIds(kids: kids, selection: selection)
    }

    var body: some View {
        VStack(spacing: 0) {
            EPModalTitleBand(title: InviteKidPickerCopy.sheetTitle)
            VStack(spacing: 0) {
                TextField(InviteKidPickerCopy.searchPlaceholder, text: $query)
                    .accessibilityLabel("Search kids")
                    .accessibilityIdentifier("invite.kids.search")
                    .autocorrectionDisabled()
                    .focused($searchFocused)
                    .toolbar {
                        ToolbarItemGroup(placement: .keyboard) {
                            Spacer(minLength: 8)
                            Button("Done") { searchFocused = false }
                                .font(.subheadline)
                                .frame(minWidth: 64, minHeight: 44)
                                .contentShape(Rectangle())
                                .accessibilityIdentifier("invite.kids.keyboardDone")
                        }
                    }
                    .padding(.horizontal, 12)
                    .frame(height: 44)
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(EP.sage, lineWidth: 1))
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Array(visible.enumerated()), id: \.element.id) { index, kid in
                    if index > 0 { Divider().padding(.horizontal, 16) }
                    Button {
                        if selection.contains(kid.id) {
                            selection.remove(kid.id)
                        } else {
                            selection.insert(kid.id)
                        }
                    } label: {
                        HStack(spacing: 12) {
                            Avatar(name: kid.name, photoUrl: kid.photoUrl, size: 32)
                            Text(kid.name).font(.subheadline.weight(.bold))
                            Spacer(minLength: 8)
                            checkbox(checked: selection.contains(kid.id))
                        }
                        .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                        .padding(.horizontal, 16)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(InviteGroupFit.pickerRowLabel(name: kid.name))
                    .accessibilityValue(selection.contains(kid.id) ? "checked" : "unchecked")
                    .accessibilityIdentifier("invite.kid.\(kid.id)")
                }
                    }
                }
                if InviteKidPickerSelection.showHelper(pickedCount: selection.count) {
                    Text(InviteKidPickerCopy.helper)
                        .font(.subheadline)
                        .foregroundStyle(SagePaint.secondaryText)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                        .accessibilityIdentifier("invite.kids.helper")
                }
                if InviteKidPickerSelection.showDone(pickedCount: selection.count) {
                    Button(InviteKidPickerCopy.done) { onPick(picked) }
                        .buttonStyle(EPProminent())
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                        .accessibilityIdentifier("invite.kids.done")
                }
            }
            .padding(.bottom, 16)
        }
        .epSheetPresentation(height: selection.isEmpty ? 385 : 410)
    }

    private func checkbox(checked: Bool) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .strokeBorder(EP.sage, lineWidth: 1.5)
                .frame(width: 24, height: 24)
                .background(checked ? EP.green : Color.clear, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            if checked {
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Color.white)
                    .accessibilityHidden(true)
            }
        }
        .accessibilityHidden(true)
    }
}
