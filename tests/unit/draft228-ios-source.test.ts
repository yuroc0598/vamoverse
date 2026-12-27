import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const form = readFileSync(new URL('../../ios-native/Vamoverse/EventForm.swift', import.meta.url), 'utf8');
const lessons = readFileSync(new URL('../../ios-native/Vamoverse/LessonsScreen.swift', import.meta.url), 'utf8');

describe('name-only camp drafts on the iPhone (228)', () => {
  it('sends publish without client gates and shows the server sentence', () => {
    expect(form).not.toContain('if publishAfterSave, !d.free, let bad = d.options.firstIndex');
    expect(form).toContain('api.run(.publishEvent, EventIdInput(eventId: saved.event.id))');
  })

  it('removes the just-created draft when publish fails, and publishes existing drafts', () => {
    expect(form).toContain('api.run(.deleteEvent, EventIdInput(eventId: saved.event.id))');
    expect(form).toContain('if isNew || detail?.event.status == "draft"');
  })

  it('reads the families range from the real camp days with the total', () => {
    expect(form).toContain('campDates.first ?? Zoned.strings(d.startDate');
    expect(form).toContain('for the day. \\(cancelSentence(full: full))');
    expect(form).toContain('let full = campPrice(first).totalCents');
  })

  it('sends one kind of price, the one the saved camp uses', () => {
    expect(form).toContain('CampPriceSent.choose(savedMode: isNew ? nil : detail?.event.pricing?.mode ?? "options"');
    expect(form).toContain('pricing: price.pricing, keepsPrice: price == .untouched)');
    expect(form).toContain('private func groupPriceCents(_ o: OptionDraft) -> Int { d.kind == "camp" ? campPrice(o).totalCents : parseCents(o.price) ?? 0 }');
    expect(form).toContain('earlyPriceCents: groupEarlyCents(o),');
    expect(form).toContain('return ownDates(o)?.count ?? campDates.count');
    expect(form).toContain('dates: ownDates(o),');
    expect(form).not.toContain('fullCamp');
  })

  it('shows and sends the days of a draft, and only sends them when they changed', () => {
    expect(form).toContain('private var setsDays: Bool { isNew || detail?.event.status == "draft" }');
    expect(form.match(/if setsDays \{/g)).toHaveLength(3);
    expect(form).toContain('let schedule = daysChanged ? EventInput.Schedule(');
    expect(form).toContain('guard setsDays, let was = pristine, detail?.days.isEmpty == false else { return setsDays }');
  })

  it('says from the lowest price when a camp has several groups', () => {
    expect(form).toContain('.map({ campPrice($0).totalCents }).min()');
    expect(form).toContain('from $\\(self.cents(lowest)). \\(cancelSentence(full: nil))');
    expect(form).toContain('guard d.options.count == 1, let first = d.options.first, let cents = parseCents(first.price), cents > 0 else { return nil }');
  })

  it('hides group fields a camp with one price for all cannot save', () => {
    expect(form).toContain('private var pricedAsWhole: Bool { !isNew && ["full", "per_day"].contains(detail?.event.pricing?.mode) }');
    expect(form).toMatch(/if !pricedAsWhole \{\n\s+ForEach\(\$d\.options\)/);
  })

  it('names the camp zone at every date and time, in and out', () => {
    const fields = form.match(/FormBoxedDate\([^\n]*/g) ?? [];
    const pair = form.slice(form.indexOf('struct FormDayPair: View {'), form.indexOf('struct EventFormScreen: View {'));
    const inPair: string[] = pair.match(/(FormBoxedDate|FormDatePicker)\([^\n]*/g) ?? [];
    expect(inPair).toHaveLength(4);
    expect(inPair.filter((field) => !field.includes('timeZone: timeZone'))).toEqual([]);
    const pairs = form.match(/FormDayPair\([^\n]*/g) ?? [];
    expect(pairs).toHaveLength(4);
    expect(pairs.filter((days) => !days.includes('timeZone: zone)'))).toEqual([]);
    const single = fields.filter((field) => !inPair.includes(field));
    expect(single).toHaveLength(8);
    expect(single.filter((field) => !field.includes('timeZone: zone)'))).toEqual([]);
    expect(form).toContain('private var zone: TimeZone { TimeZone(identifier: tz) ?? .current }');
    expect(form).toContain('Zoned.noon(firstDay.date, timeZone: tz)');
    expect(form).toContain('o.earlyUntil.flatMap { Zoned.noon($0, timeZone: tz) }');
    expect(form).toContain('Zoned.strings(o.earlyUntil, timeZone: tz).date');
    expect(form).toContain('Zoned.date(Zoned.today(tz), "09:00", timeZone: tz) { d.startTime = nine }');
    expect(form).not.toContain('dateFromCalendarString');
  })

  it('marks draft lessons not visible to families', () => {
    expect(lessons).toContain('item.statusLabel == "Draft"');
    expect(lessons).toContain('"Not visible to families"');
    expect(lessons).toContain('"Not visible to players"');
  })

  it('marks each missing publish key at its field', () => {
    expect(form).toContain('detailStrings("missing")');
    expect(form).toContain('MissingMark(marks: missingMarks, field: "title")');
    expect(form).toContain('MissingMark(marks: missingMarks, field: "place")');
    expect(form).toContain('"spots": "capacity", "price": "options.0.priceCents"');
  })

  it('reopens drafts with their saved days', () => {
    expect(form).toContain('detail.days.sorted { $0.date < $1.date }');
    expect(form).toContain('d.startTime = firstDay.startsAt');
  })

  it('reopens drafts with typed values and a blank option when empty', () => {
    expect(form).toContain('draft.price = o.priceCents == 0 ? "" : cents(o.priceCents)');
    expect(form).toContain('if d.options.isEmpty { d.options = [OptionDraft(');
  })
})
