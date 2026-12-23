// Pure helpers for the import flow: parse CSV / XLSX in the browser, detect
// columns, clean values, validate rows. No React in here so it is easy to test.

import { cleanDescription } from './cleanDescription'
import { categorizeByRules } from './categorizeRules'

// pandas / spreadsheet exports write missing cells as "nan", "NaN", "null"...
const BLANKS = new Set(['', 'nan', 'null', 'none', 'n/a', 'na', 'undefined', 'nat', '-', '--'])

export const isBlank = (value) => value == null || BLANKS.has(String(value).trim().toLowerCase())

export const cleanText = (value) => (isBlank(value) ? '' : String(value).trim().replace(/\s+/g, ' '))

export const FIELDS = [
  { key: 'date', label: 'Date', required: true },
  { key: 'amount', label: 'Amount', required: true },
  { key: 'description', label: 'Description' },
  { key: 'category', label: 'Category' },
  { key: 'type', label: 'Type (income / expense)' },
  { key: 'debit', label: 'Debit (money out)' },
  { key: 'credit', label: 'Credit (money in)' },
]

export const SAMPLE_CSV = [
  'Date,Description,Category,Type,Amount',
  '2025-01-03,Salary January,Salary,income,50000',
  '2025-01-04,Grocery store,Food,expense,1850.50',
  '2025-01-05,Metro card recharge,Transport,expense,500',
  '2025-01-07,Electricity bill,Bills,expense,2300',
  '2025-01-09,Movie night,Entertainment,expense,700',
].join('\n')

// ---------- parsing ----------

const detectDelimiter = (text) => {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || ''
  const counts = [',', ';', '\t', '|'].map((d) => [d, firstLine.split(d).length - 1])
  counts.sort((a, b) => b[1] - a[1])
  return counts[0][1] > 0 ? counts[0][0] : ','
}

// RFC 4180-style parser: quoted fields, escaped quotes, newlines inside quotes.
export function parseCsv(text) {
  const src = String(text || '').replace(/^\uFEFF/, '')
  const delimiter = detectDelimiter(src)
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i += 1 }
      else if (ch === '"') inQuotes = false
      else field += ch
    } else if (ch === '"') inQuotes = true
    else if (ch === delimiter) { row.push(field); field = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

const cellToValue = (cell) => {
  if (cell == null) return ''
  if (cell instanceof Date) return cell
  if (typeof cell === 'object') {
    if (Array.isArray(cell.richText)) return cell.richText.map((r) => r.text).join('')
    if ('result' in cell) return cellToValue(cell.result)
    if ('text' in cell) return cell.text
    if ('error' in cell) return ''
  }
  return cell
}

export async function parseSpreadsheet(buffer) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0)
  if (!sheet) return []
  const rows = []
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = []
    for (let c = 1; c <= sheet.columnCount; c += 1) values.push(cellToValue(row.getCell(c).value))
    rows.push(values)
  })
  return rows
}

// First row with at least two non-blank cells is the header.
export function splitHeader(matrix) {
  const idx = matrix.findIndex((r) => r.filter((c) => !isBlank(c)).length >= 2)
  if (idx === -1) return { headers: [], rows: [] }
  const headers = matrix[idx].map((h, i) => cleanText(h) || `Column ${i + 1}`)
  const rows = matrix.slice(idx + 1).filter((r) => r.some((c) => !isBlank(c)))
  return { headers, rows }
}

// ---------- column detection ----------

const PATTERNS = [
  ['date', /(^|\b)(date|posted|booking|value\s*date|txn\s*date|time)(\b|$)/i],
  ['type', /^(type|txn\s*type|transaction\s*type|dr\s*\/\s*cr|cr\s*\/\s*dr|direction)$/i],
  ['debit', /debit|withdraw|paid\s*out|money\s*out|spent|\bdr\b/i],
  ['credit', /credit|deposit|paid\s*in|money\s*in|received|\bcr\b/i],
  ['amount', /amount|\bamt\b|^value$|^sum$|^total$/i],
  ['category', /categor|^tag$|^label$|^head$/i],
  ['description', /desc|narration|particular|detail|memo|note|merchant|payee|remark|reference|name/i],
]

const DESC_HEADER_RE = /desc|narration|particular|detail|memo|note|merchant|payee|remark|reference|name/i

export function detectMapping(headers, rows = []) {
  const mapping = {}
  const used = new Set()
  PATTERNS.forEach(([field, re]) => {
    if (field === 'description') return // chosen from values below
    const idx = headers.findIndex((h, i) => !used.has(i) && re.test(h))
    if (idx !== -1) { mapping[field] = idx; used.add(idx) }
  })

  // Statement exports often have an ID/reference column that looks textual but
  // holds only hex IDs or timestamps. Score sample values so the real UPI/NEFT
  // narration wins even when the header name is unhelpful.
  const sample = (Array.isArray(rows) ? rows : []).slice(0, 25)
  const valuesFor = (i) => sample.map((r) => cleanText(r?.[i])).filter(Boolean)
  const scored = headers.map((h, i) => {
    if (used.has(i)) return { i, score: -Infinity }
    const values = valuesFor(i)
    if (!values.length) return { i, score: 0 }
    const narrationHits = values.filter(hasNarrationMarker).length
    const junkHits = values.filter(looksLikeIdOrTimestamp).length
    const headerHint = /desc|narration|particular|detail|memo|payee|remark/i.test(h) ? 2 : 0
    const headerPenalty = /\b(?:id|ref|time|timestamp|code|no)\b/i.test(h) ? -2 : 0
    return {
      i,
      score: (narrationHits / values.length) * 10 - (junkHits / values.length) * 8
        + headerHint + headerPenalty + Math.min(values.length, 5) / 20,
    }
  })
  scored.sort((a, b) => b.score - a.score)
  if (scored[0] && scored[0].score >= 1) {
    mapping.description = scored[0].i
    used.add(scored[0].i)
  } else {
    const idx = headers.findIndex((h, i) => !used.has(i) && DESC_HEADER_RE.test(h)
      && !(valuesFor(i).length && valuesFor(i).every(looksLikeIdOrTimestamp)))
    if (idx !== -1) { mapping.description = idx; used.add(idx) }
  }
  return mapping
}

// ---------- value parsing ----------

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const pad = (n) => String(n).padStart(2, '0')

const validYmd = (y, m, d) => {
  if (!(y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1)) return ''
  const last = new Date(y, m, 0).getDate()
  return d <= last ? `${y}-${pad(m)}-${pad(d)}` : ''
}

export function parseDate(value, order = 'DMY') {
  if (isBlank(value)) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    const utcMidnight = value.getUTCHours() === 0 && value.getUTCMinutes() === 0
    return utcMidnight
      ? validYmd(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate())
      : validYmd(value.getFullYear(), value.getMonth() + 1, value.getDate())
  }
  if (typeof value === 'number') {
    if (value > 20000 && value < 80000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000)
      return validYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
    }
    return ''
  }
  const text = String(value).trim()
  let m = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return validYmd(+m[1], +m[2], +m[3])
  m = text.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.,\s]+(\d{2,4})/)
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]
    return validYmd(y, MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1])
  }
  m = text.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})/)
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]
    return validYmd(y, MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2])
  }
  m = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]
    return order === 'MDY' ? validYmd(y, +m[1], +m[2]) : validYmd(y, +m[2], +m[1])
  }
  return ''
}

// Returns a signed number, or NaN. "(1,200)" and trailing "Dr" mean negative.
export function parseAmount(value) {
  if (isBlank(value)) return NaN
  if (typeof value === 'number') return value
  let text = String(value).trim()
  let negative = false
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1) }
  const suffix = text.match(/(cr|dr)\.?$/i)
  if (suffix) { negative = negative || suffix[1].toLowerCase() === 'dr'; text = text.slice(0, suffix.index) }
  text = text.replace(/(inr|rs\.?|usd|eur|gbp)/gi, '').replace(/[₹$€£,\s]/g, '')
  if (text.startsWith('-')) { negative = !negative; text = text.slice(1) }
  if (!/^\d*\.?\d+$/.test(text)) return NaN
  const n = Number(text)
  return negative ? -n : n
}

// Bank narrations carry their own direction marker. Prefer it over an AI / CSV
// type value: "UPI/DR/..." is an expense even if a parser guessed income.
const DIRECTION_RULES = [
  [/\b(?:upi|upv|upu|imps|neft|rtgs|ach)\s*\/?\s*(?:dr|debit)\b/i, 'expense'],
  [/\b(?:upi|upv|upu|imps|neft|rtgs|ach)\s*\/?\s*(?:cr|credit)\b/i, 'income'],
  [/\b(?:debit|debited|withdrawal|withdrawn|spent)\b/i, 'expense'],
  [/\b(?:credit|credited|deposit|deposited|received)\b/i, 'income'],
]

export const directionFromDescription = (value) => {
  const text = cleanText(value).slice(0, 80)
  const hit = DIRECTION_RULES.find(([re]) => re.test(text))
  return hit ? hit[1] : ''
}

// Transaction IDs and OCR'd timestamps are not usable payee descriptions.
const HEX_ID = /^[0-9a-f]{12,}$/i
const NUMERIC_ID = /^\d{6,}$/
const TIMESTAMP_ONLY = /(?:\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})[ T]\d{1,2}:\d{2}(?::\d{2})?/
const NARRATION_MARKER = /\b(?:upi|upv|upu|neft|imps|rtgs|ach)(?:dr|cr)?\b|\*{4,}/i
// OCR splits dates like "10/1 1/2026" and appends timestamps to reference codes.
const DATE_FRAGMENT = /\d{1,4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,4}/g
const TIME_FRAGMENT = /\b\d{1,2}:\d{2}(?::\d{2})?\b/g
// Any long alphanumeric token containing a digit is an ID / reference code.
const ID_FRAGMENT = /\b(?=[0-9a-z]*\d)[0-9a-z]{6,}\b/gi

export const looksLikeIdOrTimestamp = (value) => {
  const text = cleanText(value)
  if (!text) return false
  return HEX_ID.test(text) || NUMERIC_ID.test(text) || TIMESTAMP_ONLY.test(text)
}

// Header-only signal used by detectMapping; unchanged for CSV/XLSX files.
export const hasNarrationMarker = (value) => NARRATION_MARKER.test(cleanText(value))

// An OCR fragment is only a narration if it carries a payment-rail marker or
// still reads like words after dates, times and ID-like tokens are removed.
export const looksLikeNarration = (value) => {
  const text = cleanText(value)
  if (!text) return false
  if (NARRATION_MARKER.test(text)) return true
  const remainder = text
    .replace(DATE_FRAGMENT, ' ')
    .replace(TIME_FRAGMENT, ' ')
    .replace(ID_FRAGMENT, ' ')
  return /[A-Za-z]{3,}/.test(remainder)
}

export function parseType(value) {
  const t = cleanText(value).toLowerCase()
  if (!t) return ''
  if (/^(income|credit|cr|deposit|received|inflow|in|\+)$/.test(t)) return 'income'
  if (/^(expense|debit|dr|withdrawal|spent|outflow|out|payment|-)$/.test(t)) return 'expense'
  return directionFromDescription(t)
}

// ---------- row building + validation ----------

export const dedupeKey = (date, amount, type, description) =>
  [date, String(Number(amount)), type, String(description || '').trim().toLowerCase()].join('|')

let rowSeq = 0

// Recomputes errors / warnings for a row from its current field values.
export function validateRow(row, ctx) {
  const errors = []
  const warnings = []
  const amount = Number(row.amount)
  if (row.amount === '' || row.amount == null) errors.push('Missing amount')
  else if (!Number.isFinite(amount) || amount <= 0) errors.push('Invalid amount')
  if (!row.date) errors.push('Missing or invalid date')
  if (!['income', 'expense'].includes(row.type)) errors.push('Missing type')
  else if (row.typeUnverified) warnings.push('Needs attention: confirm type')
  if (row.category && ctx.knownCategories && !ctx.knownCategories.has(row.category.toLowerCase())) {
    warnings.push('Unknown category')
  }
  const key = errors.length ? null : dedupeKey(row.date, amount, row.type, row.description)
  const duplicate = Boolean(key && ctx.existingKeys?.has(key))
  return { ...row, errors, warnings, duplicate }
}

const finishRow = (draft, ctx) => {
  let { description, category } = draft
  description = cleanText(description)
  category = cleanText(category)
  if (category && ctx.canonicalCategories) category = ctx.canonicalCategories.get(category.toLowerCase()) || category
  const payee = cleanDescription(description)
  const ruleCategory = payee ? categorizeByRules(payee, draft.type) : ''
  if (!category || category.toLowerCase() === 'other') category = ruleCategory || 'Other'
  // Server/OCR rows keep a blanked description empty; CSV/XLSX keep their old
  // fallback label so that path behaves exactly as before.
  if (!description && !draft.keepEmptyDescription) description = category !== 'Other' ? category : `Imported ${draft.type || 'transaction'}`
  if (!description && draft.keepEmptyDescription) category = 'Other'
  const row = validateRow({ ...draft, description: description.slice(0, 200), category: category.slice(0, 40) }, ctx)
  row.checked = row.errors.length === 0 && !row.duplicate
  // Raw text is preserved for the review tooltip even when the input is blanked.
  row.rawDescription = draft.rawDescription ?? row.description
  row.payee = payee
  row.suggestedCategory = category
  row.categorySource = ruleCategory && category === ruleCategory ? 'rules' : null
  return row
}

export function buildRowsFromMatrix(rows, mapping, options, ctx) {
  const get = (r, field) => (mapping[field] == null ? '' : r[mapping[field]])
  return rows.map((r, i) => {
    const description = get(r, 'description')
    const debit = parseAmount(get(r, 'debit'))
    const credit = parseAmount(get(r, 'credit'))
    let amount = parseAmount(get(r, 'amount'))

    // Explicit Type / Debit / Credit columns are the strongest signal.
    let type = parseType(get(r, 'type'))
    if (!type && Number.isFinite(debit) && debit !== 0) type = 'expense'
    if (!type && Number.isFinite(credit) && credit !== 0) type = 'income'

    if (Number.isNaN(amount)) {
      if (Number.isFinite(debit) && debit !== 0) amount = Math.abs(debit)
      else if (Number.isFinite(credit) && credit !== 0) amount = Math.abs(credit)
    }

    // The bank's DR/CR marker beats a guessed type and beats a positive amount.
    if (!type) type = directionFromDescription(description)
    if (!type && options.defaultType === 'sign' && Number.isFinite(amount) && amount < 0) type = 'expense'
    // A user-chosen default is deliberate; "unknown" (and a positive amount
    // under "sign") leaves the type empty so validateRow flags the row.
    if (!type && (options.defaultType === 'expense' || options.defaultType === 'income')) type = options.defaultType
    if (Number.isFinite(amount)) amount = Math.abs(amount)

    return finishRow({
      key: `r${(rowSeq += 1)}`,
      line: i + 1,
      date: parseDate(get(r, 'date'), options.dateOrder),
      amount: Number.isFinite(amount) ? String(amount) : '',
      type,
      category: get(r, 'category'),
      description,
    }, ctx)
  })
}

// Rows from the server parser (PDF / image statements) are already structured.
// AI type guesses are unverified, so a DR/CR narration always wins; with no
// marker the row stays untyped and lands in "Needs attention".
export function buildRowsFromServer(list, ctx) {
  return list.map((r, i) => {
    const original = cleanText(r.description)
    const usable = looksLikeNarration(original)
    const markerType = directionFromDescription(original)
    const type = markerType || parseType(r.type)
    return finishRow({
      key: `r${(rowSeq += 1)}`,
      line: i + 1,
      date: parseDate(r.date),
      amount: r.amount === '' || r.amount == null ? '' : String(r.amount),
      type,
      // Only the bank's DR/CR marker is verified; AI/default types need a look.
      typeUnverified: Boolean(type) && !markerType,
      keepEmptyDescription: !usable,
      rawDescription: original,
      category: r.category,
      description: usable ? original : '',
    }, ctx)
  })
}
