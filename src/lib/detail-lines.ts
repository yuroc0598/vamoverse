export type DetailLine = string | null | undefined | { wrap: string }

export const NBSP = '\u00a0'

export function factGroups(line: string): string[] {
  const facts = line.split(' · ').filter(Boolean)
  return facts.map((fact, i) => (i < facts.length - 1 ? `${fact}${NBSP}·` : fact))
}

export const wrapLine = (text: string): DetailLine => ({ wrap: text })
