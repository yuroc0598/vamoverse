const LESSON = new Date(2026, 11, 2, 15, 0)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const fmtDay = (d: Date): string => `${DAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`
const fmtTime = (d: Date): string => {
  const h = d.getHours()
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour} ${h < 12 ? 'AM' : 'PM'}`
}

export function cancelExample(windowHours: number, lateFeePct: number, noun: 'lesson' | 'session'): string {
  const item = `a ${fmtDay(LESSON)}, ${fmtTime(LESSON)} ${noun}`
  if (windowHours === 0 || lateFeePct === 0) return `Example: ${item} is free to cancel until it starts.`
  const until = new Date(LESSON.getTime() - windowHours * 3_600_000)
  const price = lateFeePct === 50 ? 'half the price' : lateFeePct === 100 ? 'the full price' : `${lateFeePct}% of the price`
  return `Example: ${item} is free to cancel until ${fmtDay(until)} at ${fmtTime(until)}. After that the player pays ${price}.`
}
