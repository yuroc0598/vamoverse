export const CHAT_SEARCH_COPY = {
  menu: 'Search',
  title: 'Search in chat',
  label: 'Search',
  placeholder: 'Search messages',
  submit: 'Search',
  idle: 'Enter a word to find messages.',
  searching: 'Searching…',
  none: 'No matches.',
  more: 'Show more',
  moreFailed: 'I couldn’t load more messages.',
  failed: 'I couldn’t search this chat.',
  tryAgain: 'Try again',
  unavailable: 'This chat isn’t available.',
  back: 'Back to chat',
  me: 'Me',
  hitUnavailable: 'That message isn’t available.',
} as const

export const searchHitHref = (threadId: string, messageId: string) => `/messages/${threadId}?hit=${encodeURIComponent(messageId)}`
