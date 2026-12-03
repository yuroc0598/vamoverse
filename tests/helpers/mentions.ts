const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const mentionsName = (text: string, name: string): boolean => new RegExp(`(?<![A-Za-z0-9])${escape(name)}(?![A-Za-z0-9])`).test(text)

export const mentionsAny = (text: string, names: string[]): string[] => names.filter((name) => mentionsName(text, name))
