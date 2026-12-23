// UPI narrations usually read "UPVDR/********5479/PAYEE NAME". The raw string
// is kept on the row (and in the database); these helpers derive the readable
// payee used for display, keyword rules and saved payee mappings.

const UPI_PREFIX = /^(upi|upv)\s*\/?\s*(dr|cr)?\s*(?:\/|$)/i
const REFERENCE_PART = /^(?:[*x#•]{2,}[\d\s]*|\d{6,})$/i

// Shared key for payee memory: lowercased, trimmed, whitespace collapsed.
export const normalizePayee = (value) =>
  String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

export function cleanDescription(raw) {
  const original = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!original) return ''

  const prefix = original.match(UPI_PREFIX)
  if (!prefix) return original

  // Everything after the prefix is slash-separated: masked account / reference
  // segments first, then the payee name. Truncated names keep their trailing "...".
  const payee = original
    .slice(prefix[0].length)
    .split(/\s*\/\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !REFERENCE_PART.test(part))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  // A prefix with no remaining payee (e.g. "UPVDR/********5479/") keeps the raw.
  return payee || original
}
