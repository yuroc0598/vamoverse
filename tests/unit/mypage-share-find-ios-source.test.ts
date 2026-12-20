import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const page = readFileSync(new URL('../../ios-native/Vamoverse/MyPageScreen.swift', import.meta.url), 'utf8');
const edit = readFileSync(new URL('../../ios-native/Vamoverse/MyPageEditScreen.swift', import.meta.url), 'utf8');
const me = readFileSync(new URL('../../ios-native/Vamoverse/MeScreen.swift', import.meta.url), 'utf8');
const provider = readFileSync(new URL('../../ios-native/Vamoverse/ProviderScreen.swift', import.meta.url), 'utf8');
const book = readFileSync(new URL('../../ios-native/Vamoverse/AvailabilityBookScreen.swift', import.meta.url), 'utf8');
const find = readFileSync(new URL('../../ios-native/Vamoverse/FindScreen.swift', import.meta.url), 'utf8');
const share = readFileSync(new URL('../../ios-native/Vamoverse/ShareViews.swift', import.meta.url), 'utf8');
const navigator = readFileSync(new URL('../../ios-native/Vamoverse/Navigator.swift', import.meta.url), 'utf8');

describe('my page and find (build 83 slice E)', () => {
  it('settings hides the profile entry; my page edit owns photo, name and username rows', () => {
    expect(me).toContain('settings.account.filter { $0.id != "settings.profile" }');
    for (const id of ['mypageEdit.photo', 'mypageEdit.name', 'mypageEdit.username']) {
      expect(edit).toContain(`"${id}"`);
    }
    expect(edit).toContain('navigator.open(.account, isProvider:');
  });
  it('my page share routes directly to the single screen — no menu, no standalone QR page', () => {
    expect(page).toContain('NavigationLink(value: AppLink.myPageShare(url:');
    expect(page).toContain('"mypage.share"');
    expect(page).not.toContain('Menu {');
    expect(navigator).toContain('case .myPageShare(let url): MeShareScreen(share: .init(url: url, text: ""))');
    for (const id of ['mypage.share.copy', 'mypage.share.textInvite', 'mypage.share.qr']) {
      expect(provider).toContain(`"${id}"`);
    }
    expect(me).toContain('"me.share.qr"');
    expect(share).toContain('struct ShareQRScreen');
    expect(me).not.toContain('me.share.send');
  });
  it('public rates right-align with per player below the amount', () => {
    expect(page).toContain('rightSub: single ? nil : "per player"');
    expect(page).toContain('rightSub');
  });
  it('visitor court rows carry a location pin and still open availability', () => {
    expect(provider).toContain('mappin.and.ellipse');
    expect(provider).toContain('"provider.court.\\(court.id)"');
    expect(provider).toContain('Button { booking = true }');
  });
  it('full-calendar strip keeps its scroll position on date taps', () => {
    expect(book).toContain('stripPicked = true');
    expect(book).toContain('if stripPicked {');
  });
  it('find keeps a compact title-side switcher with filters behind a disclosure', () => {
    expect(find).toContain('EPSegmented(selection: $side');
    expect(find).toContain('label: "Find", identifier: "find.side", buttonHeight: 28');
    expect(find).toContain('DisclosureGroup(filtersLabel');
    expect(find).toContain('DisclosureGroup(playersFiltersLabel');
    expect(find).toContain('"Filters · \\(count)"');
    expect(find).toContain('FindFilterRow(label: "For")');
    expect(find).toContain('"find.filters"');
    expect(find).toContain('trailing: { sideSwitcher }');
  });
});
