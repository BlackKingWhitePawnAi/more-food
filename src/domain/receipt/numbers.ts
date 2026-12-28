const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)

/** Parse a bounded decimal exactly, rejecting precision that would have to be rounded. */
export function decimalInteger(text: string, fractionalDigits: number): number | null {
  const match = /^(\d{1,18})(?:[.,](\d+))?$/u.exec(text)
  if (!match || (match[2]?.length ?? 0) > fractionalDigits) return null
  const amount = BigInt(match[1]! + (match[2] ?? '').padEnd(fractionalDigits, '0'))
  return amount <= maxSafe ? Number(amount) : null
}

export function parseMoneyMinor(text: string): number | null {
  const amount = text.trim().replace(/\s*(?:₽|руб\.?|р\.)$/iu, '').trim()
  // Thousands groups are separated by spaces, never by ambiguous mixed punctuation.
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/u.test(amount)) return null
  return decimalInteger(amount.replace(/[ \u00a0\u202f]/gu, ''), 2)
}
