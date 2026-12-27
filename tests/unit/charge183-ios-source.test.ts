import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const booking = readFileSync(new URL('../../ios-native/Vamoverse/BookingScreen.swift', import.meta.url), 'utf8');
const models = readFileSync(new URL('../../ios-native/VamoKit/Sources/VamoKit/PlayerModels.swift', import.meta.url), 'utf8');

describe('planned card charge on the iPhone (183)', () => {
  it('decodes the planned charge on the booking read', () => {
    expect(models).toContain('public struct PlannedCharge: Decodable');
    expect(models).toContain('public let plannedCharge: PlannedCharge?');
  })

  it('pins the charge chip first on the pill, web-exact', () => {
    expect(booking).toContain('private var chargeChip: String?');
    expect(booking).toContain('total (\\(VamoFormat.money(planned.amountCents)) + \\(VamoFormat.money(planned.processingFeeCents)) fee)');
    expect(booking).toContain('if let chip = chargeChip { return (chip, .unpaid) }');
  })
})
