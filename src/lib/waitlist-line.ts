export const FULL_OPTION_WAITLIST = 'This option is full. You’re joining the waitlist. Nothing is charged.'

export const WAITLIST_NOTHING_CHARGED = 'Nothing was charged.'

export function waitlistedTitle({ name, eventTitle, optionLabel }: { name: string; eventTitle: string; optionLabel: string }): string {
  const first = name.trim().split(/\s+/)[0] ?? name
  return `${first} is on the waitlist for ${eventTitle}, ${optionLabel}.`
}
