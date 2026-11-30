import { describe, expect, it } from 'vitest'
import { optionDates } from '@/lib/event-option-dates'

const days = ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05', '2027-06-08', '2027-06-09', '2027-06-10', '2027-06-11', '2027-06-12', '2027-06-13']
const loaded = (dates: string[]) => ({ from: dates[0] ?? '', to: dates.at(-1) ?? '' })

describe('camp edit form group days', () => {
  it('a title-only save leaves out the days of a gapped group so the server keeps them exactly', () => {
    const week1 = ['2027-06-01', '2027-06-02', '2027-06-03', '2027-06-04', '2027-06-05', '2027-06-13']
    expect(optionDates({ id: 'eop_1', ...loaded(week1), loaded: loaded(week1) }, days)).toBeUndefined()
  })

  it('sends days when the coach changed a range, and for a new group', () => {
    expect(optionDates({ id: 'eop_1', from: '2027-06-01', to: '2027-06-05', loaded: { from: '2027-06-01', to: '2027-06-13' } }, days)).toEqual(days.slice(0, 5))
    expect(optionDates({ from: '2027-06-08', to: '2027-06-12' }, days)).toEqual(days.slice(5, 10))
    expect(optionDates({ id: 'eop_1', from: '', to: '', loaded: { from: '2027-06-08', to: '2027-06-12' } }, days)).toBeNull()
  })
})
