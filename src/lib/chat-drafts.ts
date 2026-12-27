"use client"
const drafts = new Map<string, string>()

export function readDraft(threadId: string): string {
  return drafts.get(threadId) ?? ''
}

export function saveDraft(threadId: string, text: string): void {
  if (text) drafts.set(threadId, text)
  else drafts.delete(threadId)
}
