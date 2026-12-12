import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Juniors-only options never offer adult pills (server 403 audience_juniors).
const kit = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/EventInviteFilter.swift', import.meta.url), 'utf8');
const search = readFileSync(new URL('../../ios-native/Vamoverse/EventInviteSearch.swift', import.meta.url), 'utf8');
const screen = readFileSync(new URL('../../ios-native/Vamoverse/EventDetailsScreen.swift', import.meta.url), 'utf8');

describe('invite audience gate', () => {
  it('filter matches juniors/adults/open by option audience', () => {
    expect(kit).toContain('public static func audienceMatch(client: Client, audience: String?) -> Bool');
    expect(kit).toContain('case "juniors": return client.junior');
    expect(kit).toContain('case "adults": return !client.junior');
  });
  it('component threads the day audience into suggestions', () => {
    expect(search).toContain('var audience: String? = nil');
    expect(search).toContain('excludedIds: excludedIds, audience: audience)');
    expect(screen).toContain('audience: data.view.audience,');
  });
});
