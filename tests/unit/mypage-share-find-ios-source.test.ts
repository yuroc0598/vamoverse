import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const load = (name: string) => readFileSync(new URL(`../../ios-native/Vamoverse/${name}`, import.meta.url), 'utf8');
const share = load('ShareProfileScreen.swift');
const me = load('MeProfile.swift');
const provider = load('ProviderScreen.swift');
const book = load('AvailabilityBookScreen.swift');
const find = load('FindScreen.swift');
const views = load('ShareViews.swift');
const navigator = load('Navigator.swift');
const sheet = load('TextInviteSheet.swift');

describe('share profile and find (build 83 slice E follow-up)', () => {
  it('settings hides the profile entry; Edit profile owns Name and Username rows', () => {
    expect(me).not.toContain('settings.profile');
    const edit = load('EditProfileScreen.swift');
    for (const id of ['editProfile.name', 'editProfile.username']) {
      expect(edit).toContain(`"${id}"`);
    }
  });
  it('Me share routes to the single Share screen with card, four actions and pending invites', () => {
    expect(me).toContain('NavigationLink(value: AppLink.shareProfile)');
    expect(me).toContain('"me.share"');
    expect(navigator).toContain('case .shareProfile: ShareProfileScreen(account: account)');
    expect(navigator).toContain('case .myPageShare: ShareProfileScreen(account: account)');
    expect(share).toContain('ShareProfileCard(data: data)');
    expect(share).toContain('UnevenRoundedRectangle(topLeadingRadius: 20, topTrailingRadius: 20)');
    expect(share).toContain('.offset(x: 16, y: 36)');
    expect(share).toContain('.overlay(Circle().stroke(Color.white, lineWidth: 3))');
    expect(share).toContain('fill: Color(hex: 0xF1F3F4)');
    expect(share).toContain('.zIndex(1)');
    expect(share).toContain('VStack(alignment: .leading, spacing: 6) {');
    for (const id of ['share.text', 'share.copy', 'share.save', 'share.scan']) {
      expect(share).toContain(`"${id}"`);
    }
    expect(share).toContain('"Not joined yet (\\(data.invites.count))"');
    expect(share).toContain('let emailed = invite.phone == nil');
    expect(share).toContain('"Not sent yet"');
    expect(share).toContain('if invite.needsSending {');
    expect(share).toContain('"\\(destination) · Not sent yet"');
    expect(share).toContain('"Send"');
    expect(share).toContain('.accessibilityIdentifier("share.send.\\(invite.id)")');
    expect(share).toContain('"Invite sent."');
    expect(share).toContain('.getMePage, NoInput())');
    expect(share).toContain('first { $0.key == "share" }?.share?.url');
    expect(share).toContain('session.api.run(.listShareTextInvites, NoInput())');
    expect(views).toContain('struct ShareQRScreen');
  });
  it('send-by-text shows the link and sends through the share endpoint', () => {
    expect(share).toContain('TextInviteSheet(link: data.qrUrl)');
    expect(sheet).toContain('session.api.run(.sendShareTextInvite, ShareTextInviteInput(phone:')
    expect(sheet).toContain('"They get a link to your profile. Anybody without an account can join from there."');
    expect(sheet).toContain('.accessibilityIdentifier("share.textInvite.send")');
  });
  it('visitor court rows carry a location pin and still open availability', () => {
    expect(provider).toContain('Image(systemName: "mappin")');
    expect(provider).toContain('"provider.court.\\(court.id)"');
    expect(provider).toContain('Button { booking = true }');
  });
  it('full-calendar strip keeps its scroll position on date taps', () => {
    expect(book).toContain('stripPicked = true');
    expect(book).toContain('if stripPicked {');
  });
  it('find switch is readable and filters open inline with Done', () => {
    expect(find).toContain('FindSideSwitch(selection: $side');
    expect(find).toContain('0xB8DACB');
    expect(find).toContain('0x173E2B');
    expect(find).toContain('0x375749');
    expect(find).not.toContain('EPSegmented(selection: $side');
    expect(find).toContain('accessibilityIdentifier("find.side")');
    expect(find).toContain('Label(filtersOpen ? "Done" : "Filters"');
    expect(find).not.toContain('DisclosureGroup(');
    expect(find).toContain('"All levels"');
    expect(find).toContain('"find.who"');
    expect(find).toContain('FindFilterRow(label: "For")');
    expect(find).toContain('"find.filters"');
    expect(find).toContain('trailing: { sideSwitcher }');
  });
});
