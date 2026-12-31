import { parseMoney, sum, validDay } from '../../../domain/core/math'
import {
  canonicalIssuerReference,
  MAX_IMPORT_ISSUES,
  MAX_IMPORT_ROWS,
  specialStatementRow,
  validateParsedStatement,
} from '../../../domain/statements/statement-import'
import type {
  ImportIssueCode,
  IssuerLoan,
  ParsedStatement,
  StatementBucket,
  StatementField,
  StatementImportRow,
  StatementIssuer,
  StatementRowKind,
} from '../../../domain/statements/statement-import'

export type ReadAmount = { amount: number; mark: '' | 'plus' | 'minus' | 'cr' | 'dr'; alternate?: number }
export type OcrRowAmount = ReadAmount | 'ambiguous' | 'unreadable'
export interface Word {
  t: string
  x0: number
  x1: number
  y: number
  h: number
  /** An isolated issuer amount cell's evidence. Never stored in the vault. */
  ocrAmount?: OcrRowAmount
}
interface Line {
  words: Word[]
  y: number
  h: number
  text: string
}
export interface StatementPage {
  width: number
  height: number
  words: Word[]
  method: 'text' | 'ocr' | 'unreadable'
  /** Labels have been verified for these template-specific, isolated boxes. */
  summary?: ParsedStatement['printed']
  period?: Pick<ParsedStatement['period'], 'statementDate' | 'due'>
  /** Readings from isolated OCR passes, compared with the full page text. */
  periodCandidates?: { due?: string[]; cycles?: [string, string][] }
}
export const MAX_PAGE_WORDS = 12_000
export function pageLines(p: StatementPage): Line[] {
  const ls: Line[] = []
  for (const w of [...p.words].sort((a, b) => a.y - b.y || a.x0 - b.x0)) {
    let hit: Line | undefined
    for (let i = ls.length - 1; i >= 0 && w.y - ls[i].y <= Math.max(2, w.h * 0.4); i--) {
      if (w.y - ls[i].y <= Math.max(2, Math.min(w.h, ls[i].h) * 0.4)) {
        hit = ls[i]
        break
      }
    }
    if (hit) hit.words.push(w)
    else ls.push({ y: w.y, h: w.h, words: [w], text: '' })
  }
  for (const line of ls)
    line.text = line.words
      .sort((a, b) => a.x0 - b.x0)
      .map((w) => w.t)
      .join(' ')
      .trim()
  return ls
}
/** The word that covers a character position of the line's text. */
const wordAt = (line: Line, index: number) => {
  let offset = 0
  for (const word of line.words) {
    if (index < offset + word.t.length) return word
    offset += word.t.length + 1
  }
}
export const within = (words: Word[], x0: number, x1: number) =>
  words
    .filter((w) => w.x0 >= x0 && w.x0 < x1)
    .map((w) => w.t)
    .join(' ')
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
function dateOf(y: number, m: number, d: number): string | undefined {
  const day = [y, String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-')
  try {
    return validDay(day)
  } catch {
    return
  }
}
const year = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y))
const dateTokens = [
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/,
  /^(\d{1,2})\s*([/.-])\s*(\d{1,2})\s*\2\s*(\d{4}|\d{2})(?!\d)/,
  /^(\d{1,2})(?:st|nd|rd|th)?[\s./-]*([a-z]{3,9})\.?[\s,./'’–-]*(\d{4}|\d{2})(?!\d)/i,
] as const
/** A date is read in issuer-local day/month order. Time is optional source
 * evidence; unlike a manual entry, missing time is never filled in. */
export function leadingDate(raw: string): { day: string; time?: string; rest: string } | undefined {
  const s = raw.trim().replace(/^(?:VISA|RUPAY\w*)\s+/i, '')
  let m: RegExpExecArray | null = null,
    day: string | undefined
  if ((m = dateTokens[0].exec(s))) day = dateOf(+m[1], +m[2], +m[3])
  else if ((m = dateTokens[1].exec(s))) day = dateOf(year(m[4]), +m[3], +m[1])
  else if ((m = dateTokens[2].exec(s)))
    day = dateOf(year(m[3]), 1 + months.indexOf(m[2].slice(0, 3).toLowerCase()), +m[1])
  if (!m || !day) return
  let rest = s.slice(m[0].length).replace(/^[\s|·\]:–-]+/, '')
  const time = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?(?:\s*([AP])\.?M\.?)?(?![:\d])/i.exec(rest)
  if (!time) return { day, rest }
  let hour = +time[1]
  if (hour > 23 || (time[3] && (hour < 1 || hour > 12))) return { day, rest }
  if (time[3]) hour = (hour % 12) + (time[3].toUpperCase() === 'P' ? 12 : 0)
  rest = rest.slice(time[0].length).trimStart()
  return { day, time: String(hour).padStart(2, '0') + ':' + time[2], rest }
}
const dateOnly = (s: string) => leadingDate(s)?.day
const shortDate = /^(\d{1,2})\s+([A-Z]{3})(?![A-Z])/i
const exactShortDate = /^\d{1,2}\s+[A-Z]{3}$/i
const dayMillis = 86_400_000
const distance = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / dayMillis
export function readAmount(raw: string, ocr = false): ReadAmount | undefined {
  const symbol = ocr ? '(?:₹|INR|Rs\\.?|[%¥=@€])' : '(?:₹|INR|Rs\\.?)'
  // Grouping is validated by parseMoney; never delete or replace a recognized digit.
  const text = raw
    .trim()
    .replace(/(\d)\s+(\.\d{1,2})(?!\d)/g, '$1$2')
    .replace(/−/g, '-')
  const m = new RegExp(
    '^([+\\-])?\\s*' + symbol + '?\\s*([+\\-])?\\s*(\\d[\\d,]*(?:\\.\\d{1,2})?)\\s*(CR|DR)?\\.?$',
    'i',
  ).exec(text)
  if (!m || (m[1] && m[2]) || ((m[1] || m[2]) && m[4])) return
  try {
    const sign = m[1] || m[2],
      suffix = m[4]?.toLowerCase() as 'cr' | 'dr' | undefined
    return { amount: parseMoney(m[3]), mark: sign === '+' ? 'plus' : sign === '-' ? 'minus' : (suffix ?? '') }
  } catch {
    return
  }
}
const nonAsciiControl = /[\u0000-\u001f\u007f-\u009f]/gu
const safeDescription = (s: string) => s.replace(nonAsciiControl, ' ').replace(/\s+/g, ' ').trim()
const candidateDate = /^\s*(?:VISA|RUPAY\w*)?\s*\d{1,2}\s*(?:[/.-]\s*\d{1,2}|[A-Za-z]{3}\b)/i
const has = (lines: Line[], re: RegExp) => lines.some((l) => re.test(l.text))
const isForeign =
  /\b(?:USD|EUR|GBP|AUD|CAD|AED|JPY|SGD|HKD|CHF|CNY|THB|NZD|ZAR|KRW|MYR|IDR|PHP|TWD|VND|BDT|PKR|LKR|NPR|SAR|QAR|OMR|KWD|BHD|TRY|RUB|BRL|MXN|SEK|NOK|DKK|PLN|CZK|ILS|EGP|NGN|KES|ARS|CLP|COP|PEN|ISK|foreign currency)\b|[$£€¥₩₽₺₫]/i
const isInr = /\b(?:INR|Indian rupees?)\b|₹/i
const explicitCurrencyLabel =
  /^(?:(?:statement|billing|account|card|base)\s+currency(?:\s+code)?|currency(?:\s+code)?)\s*[:=|]\s*(.*)$/i
const namedCurrencyLabel =
  /^(?:(?:statement|billing|account|card|base)\s+currency(?:\s+code)?|currency\s+code)(?!\s+(?:conversion|markup|exchange|rate)\b)(?:\s+(?:is\s+)?(.*))?$/i
const bareCurrencyLabel =
  /^currency(?:\s+((?:[A-Za-z]{3}(?!\w)|Indian rupees?|[₹$£€¥]|Rs\.?)(?:\s*\([^)]*\))?(?:\s*[/,]\s*.+)?))?$/i
const currencyDeclaration = (lines: Line[][]): boolean => {
  let inr = false
  for (const ls of lines)
    for (const [i, l] of ls.entries()) {
      // A currency declaration refers to the statement, not the original
      // merchant transaction (which may have been converted by the issuer).
      // Bare "Currency conversion charges..." boilerplate is not a declaration.
      const m =
        explicitCurrencyLabel.exec(l.text) ??
        namedCurrencyLabel.exec(l.text) ??
        bareCurrencyLabel.exec(l.text) ??
        /^all amounts(?: are)?(?: shown| stated| expressed)? in\s+(.+)$/i.exec(l.text)
      if (!m) continue
      const below = ls[i + 1]
      const value = m[1] || (below && below.y - l.y <= l.h * 3 && below.text) || ''
      // Conflicting, unknown or multiple currency declarations cannot be
      // silently resolved by the chosen INR card or a familiar layout.
      if (!/^(?:INR|Indian rupees?|₹)(?:\s*\((?:INR|Indian rupees?|₹|Rs\.?)\))?\s*$/i.test(value))
        throw new LayoutError('unsupported')
      inr = true
    }
  return inr
}
const blankAmount = (s: string) => !s.trim() || /^[–—-]$/.test(s.trim())
interface Context {
  p: StatementPage[]
  lines: Line[][]
  data: ParsedStatement
  issue: (code: ImportIssueCode, page: number) => void
  put: (key: StatementField, amount: number | undefined, page?: number) => void
  row: (
    day: NonNullable<ReturnType<typeof leadingDate>>,
    desc: string,
    amount: number,
    kind: StatementRowKind,
    bucket: StatementBucket,
    page: number,
    postedDay?: string,
    issuerInstallment?: StatementImportRow['issuerInstallment'],
    issuerInstallmentConflict?: true,
  ) => void
}
function context(issuer: StatementIssuer, p: StatementPage[], lines: Line[][]): Context {
  const data: ParsedStatement = {
    version: 1,
    issuer,
    currency: 'INR',
    pages: p.map((x) => x.method),
    period: {},
    printed: {},
    issues: [],
    rows: [],
  }
  const seen = new Set<string>(),
    conflicted = new Set<StatementField>()
  const issue: Context['issue'] = (code, page) => {
    const id = code + ':' + page
    if (!seen.has(id) && data.issues.length < MAX_IMPORT_ISSUES) {
      seen.add(id)
      data.issues.push({ code, page })
    }
  }
  p.forEach((page, i) => {
    if (page.method === 'unreadable' || !page.words.length) issue('unreadable-page', i + 1)
  })
  return {
    p,
    lines,
    data,
    issue,
    put(key, amount, page = 1) {
      if (amount === undefined || conflicted.has(key)) return
      if (data.printed[key] !== undefined && data.printed[key] !== amount) {
        delete data.printed[key]
        conflicted.add(key)
        issue('conflicting-summary', page)
      } else data.printed[key] = amount
    },
    row(date, description, amount, kind, bucket, page, postedDay, issuerInstallment, issuerInstallmentConflict) {
      const clean = safeDescription(description)
      if (!clean || clean.length > 280 || amount <= 0) {
        issue('unreadable-row', page)
        return
      }
      if (data.rows.length >= MAX_IMPORT_ROWS) throw new LayoutError('too-many-rows')
      data.rows.push({
        id: 'row:' + (data.rows.length + 1),
        day: date.day,
        ...(date.time && { time: date.time }),
        ...(postedDay && { postedDay }),
        description: clean,
        amount,
        ...(issuerInstallment && { issuerInstallment }),
        ...(issuerInstallmentConflict && { issuerInstallmentConflict }),
        direction: ['payment', 'refund', 'cashback', 'other-credit'].includes(kind) ? 'credit' : 'charge',
        kind,
        bucket,
        page,
      })
    },
  }
}
function signedSummary(text: string, key: StatementField, ocr = false) {
  const v = readAmount(text, ocr)
  if (!v) return
  if (v.mark === 'minus' || v.mark === 'cr')
    return key === 'previousBalance' || key === 'totalDue' ? -v.amount : undefined
  return v.amount
}
function printed(c: Context, labels: Partial<Record<StatementField, RegExp>>, lines: Line[], ocr: boolean, page = 1) {
  for (const l of lines)
    for (const [field, pattern] of Object.entries(labels)) {
      const found = pattern.exec(l.text)
      if (found) c.put(field as StatementField, signedSummary(found[1], field as StatementField, ocr), page)
    }
}
type HeaderBox = readonly [number, number, number, number]
export const hdfcDuePanel: HeaderBox = [0.84, 0.3, 0.993, 0.368]
export const scapiaCyclePanel: HeaderBox = [0.65, 0.025, 0.993, 0.14]
const inPanel = (p: StatementPage, [left, top, right, bottom]: HeaderBox, x: number, y: number) =>
  x >= left * p.width && x < right * p.width && y >= top * p.height && y <= bottom * p.height
const exactDate = (text: string) => {
  const d = leadingDate(text)
  return d && !d.rest && !d.time ? d.day : undefined
}
const exactRange = (text: string): [string, string] | undefined => {
  const m = /^(.+?)\s+(?:to|through|[-–—])\s+(.+)$/i.exec(text)
  const start = m && exactDate(m[1]),
    close = m && exactDate(m[2])
  if (start && close) return [start, close]
}
/** Only isolated, explicitly labeled fields count. Read the complete value
 * on the label line or immediately below in the bounded issuer cell. Keep
 * every distinct credible reading so a second one cannot silently win. */
function panelValues<T>(
  p: StatementPage,
  words: Word[],
  box: HeaderBox,
  label: RegExp,
  parse: (s: string) => T | undefined,
) {
  const lines = pageLines({ ...p, words: words.filter((w) => inPanel(p, box, w.x0, w.y)) })
  const values: T[] = []
  for (const [i, l] of lines.entries()) {
    const m = label.exec(l.text)
    if (!m) continue
    if (m[1]) {
      const value = parse(m[1])
      if (value !== undefined) values.push(value)
      continue
    }
    for (let j = i + 1; j < lines.length && lines[j].y - l.y <= p.height * 0.04; j++) {
      const value = parse(lines[j].text)
      if (value === undefined) break
      values.push(value)
    }
  }
  return values
}
const hdfcDueLabel = /^(?:payment\s+)?due\s+date(?:\s*[:|]\s*|\s+|$)(.*)$/i
export const hdfcDueDates = (p: StatementPage, words = p.words) =>
  panelValues(p, words, hdfcDuePanel, hdfcDueLabel, exactDate)
export const scapiaCycleDates = (p: StatementPage, words = p.words) =>
  panelValues(p, words, scapiaCyclePanel, /^billing\s+cycle(?:\s*[:|]\s*|\s+|$)(.*)$/i, exactRange)
function period(c: Context) {
  const ls = c.lines[0] ?? []
  type DateField = 'start' | 'close' | 'statementDate' | 'due'
  const dates = new Map<DateField, Set<string>>([
    ['start', new Set()],
    ['close', new Set()],
    ['statementDate', new Set()],
    ['due', new Set()],
  ])
  const add = (k: DateField, v: string | undefined, page = 1) => {
    const set = dates.get(k)!
    if (!v || set.has(v)) return
    if (set.size) c.issue('period-conflict', page)
    set.add(v)
  }
  const firstPage = c.p[0],
    isHdfc = c.data.issuer === 'hdfc'
  add('statementDate', firstPage.period?.statementDate)
  add('due', firstPage.period?.due)
  if (isHdfc)
    for (const date of [...hdfcDueDates(firstPage), ...(firstPage.periodCandidates?.due ?? [])]) add('due', date)
  const dateReg =
    /(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*(?:\d{4}|\d{2})\b|\d{1,2}(?:st|nd|rd|th)?[\s./-]*[A-Za-z]{3,9}[\s,./'’–-]*(?:\d{4}|\d{2})\b)/g
  const statementDateLabel = /(?:statement\s*(?:date|generated on)|billing\s*date)\s*[:|]?\s*/i
  const closeLabel = /(?:billing\s*cycle end|period end|closing date)\s*[:|]?\s*/i
  const dueLabel = /(?:payment\s+due(?:\s+date)?|due\s+(?:date|on)|pay\s+by)\s*[:|]?\s*/i
  const periodLabel = /(?:statement\s+period|billing\s+(?:period|cycle)|statement\s+from|period\s+from)\s*[:|]?\s*/i
  let shortRange: [string, string] | undefined, dueShort: string | undefined
  const readField = (line: Line, at: number, re: RegExp, k: DateField) => {
    const m = re.exec(line.text)
    if (!m) return
    // Match the coordinates of this label, not a neighboring field. The
    // recognized HDFC cell uses the stricter isolated-value reader above.
    const x = wordAt(line, m.index)?.x0
    const isolated =
      k === 'due' &&
      isHdfc &&
      x !== undefined &&
      inPanel(firstPage, hdfcDuePanel, x, line.y) &&
      hdfcDueLabel.test(line.text.slice(m.index))
    const partial = isolated ? exactShortDate : shortDate
    const tail = line.text.slice(m.index + m[0].length).trim(),
      same = isolated ? undefined : dateOnly(tail)
    add(k, same)
    if (k === 'due' && !same && partial.test(tail)) dueShort = tail
    if (same || x === undefined || (isolated && tail)) return
    for (const below of ls.slice(at + 1, at + 4).filter((l) => l.y - line.y <= line.h * 3)) {
      const v = within(below.words, x - 6, x + firstPage.width * 0.19).trim(),
        date = isolated ? undefined : dateOnly(v)
      if (date) {
        add(k, date)
        break
      }
      if (k === 'due' && partial.test(v)) dueShort = v
    }
  }
  for (const [i, l] of ls.entries()) {
    readField(l, i, closeLabel, 'close')
    readField(l, i, statementDateLabel, 'statementDate')
    readField(l, i, dueLabel, 'due')
    const m = periodLabel.exec(l.text)
    if (m && !l.text.slice(m.index + m[0].length).trim()) {
      // The range can also be printed in its own cell under the label.
      const x = wordAt(l, m.index)?.x0
      const value =
        x === undefined
          ? undefined
          : ls
              .slice(i + 1, i + 3)
              .filter((b) => b.y - l.y <= l.h * 3)
              .map((b) => exactRange(within(b.words, x - 6, x + firstPage.width * 0.3)))
              .find(Boolean)
      if (value) {
        add('start', value[0])
        add('close', value[1])
      }
    } else if (m) {
      const tail = l.text.slice(m.index + m[0].length)
      const first = leadingDate(tail),
        then = first && leadingDate(first.rest.replace(/^(?:to|through)\s+/i, ''))
      if (first && then) {
        add('start', first.day)
        add('close', then.day)
      } else {
        const found = [...tail.matchAll(dateReg)].map((m) => dateOnly(m[0])).filter(Boolean)
        if (found.length === 2) {
          add('start', found[0])
          add('close', found[1])
        }
      }
    }
    if (c.data.issuer === 'slice') {
      const range = /^(\d{1,2}\s+[A-Z]{3})\s*[-–—]\s*(\d{1,2}\s+[A-Z]{3})$/i.exec(l.text)
      if (range) shortRange = [range[1], range[2]]
    }
  }
  if (c.data.issuer === 'sbi')
    for (const { start, close, page } of sbiPeriods(c)) {
      add('start', start, page)
      add('close', close, page)
    }
  if (c.data.issuer === 'scapia')
    for (const [i, page] of c.p.entries()) {
      if (i === 0 || page.method === 'unreadable') continue
      for (const [start, close] of [...scapiaCycleDates(page), ...(page.periodCandidates?.cycles ?? [])]) {
        add('start', start, i + 1)
        add('close', close, i + 1)
      }
    }
  const unique = (k: DateField) => {
    const opts = dates.get(k)!
    return opts.size === 1 ? [...opts][0] : undefined
  }
  let start = unique('start'),
    close = unique('close'),
    due = unique('due')
  const statementDate = unique('statementDate')
  const derived: ('start' | 'close' | 'due')[] = []
  const useShort = (s: string, y: number) => {
    const m = shortDate.exec(s)
    return (m && dateOf(y, months.indexOf(m[2].toLowerCase()) + 1, +m[1])) || undefined
  }
  const dated = c.data.rows.map((r) => r.postedDay ?? r.day)
  if (
    shortRange &&
    !start &&
    !close &&
    dated.length &&
    dates.get('start')!.size === 0 &&
    dates.get('close')!.size === 0
  ) {
    const years = new Set(dated.flatMap((d) => [+d.slice(0, 4), +d.slice(0, 4) + 1]))
    const candidates = [...years].flatMap((y) => {
      const b = useShort(shortRange![1], y),
        current = useShort(shortRange![0], y),
        a = current && b && current <= b ? current : useShort(shortRange![0], y - 1)
      return a && b && distance(a, b) >= 14 && distance(a, b) <= 62 && dated.every((d) => d >= a && d <= b)
        ? [[a, b]]
        : []
    })
    if (candidates.length === 1) {
      ;[start, close] = candidates[0]
      derived.push('start', 'close')
    }
  }
  if (!due && close && dueShort && dates.get('due')!.size === 0) {
    const y = +close.slice(0, 4),
      options = [useShort(dueShort, y), useShort(dueShort, y + 1)].filter((d): d is string =>
        Boolean(d && distance(close!, d) >= 0 && distance(close!, d) <= 62),
      )
    if (options.length === 1) {
      due = options[0]
      derived.push('due')
    }
  }
  c.data.period = {
    ...(start && { start }),
    ...(close && { close }),
    ...(statementDate && { statementDate }),
    ...(due && { due }),
    ...(derived.length && { yearDerived: derived }),
  }
  if (
    (start && close && start > close) ||
    (close && due && close > due) ||
    (statementDate && due && statementDate > due)
  )
    c.issue('period-conflict', 1)
  // Scapia dates the billed installment on the day after the cycle it is part
  // of. Keep the printed date and place the row on that cycle's last day.
  if (c.data.issuer === 'scapia' && close)
    for (const r of c.data.rows)
      if (r.bucket === 'emi' && !r.postedDay && r.day === statementDate && distance(close, r.day) === 1)
        r.postedDay = close
  // HDFC bills the tax on last month's EMI here, dated on the previous close.
  if (isHdfc && start)
    for (const r of c.data.rows)
      if (
        !r.postedDay &&
        /\b[ICSU]?GST\b/i.test(r.description) &&
        r.direction === 'charge' &&
        r.day < start &&
        distance(r.day, start) === 1
      )
        r.postedDay = start
  for (const r of c.data.rows) {
    const d = r.postedDay ?? r.day
    if ((start && d < start) || (close && d > close)) c.issue('row-outside-period', r.page)
  }
}
const sliceFields: Partial<Record<StatementField, RegExp>> = {
  spends: /^spends\s+(.+)$/i,
  combinedCredits: /^refunds & repayments\s+(.+)$/i,
  cashback: /^cashback\s+(.+)$/i,
  interest: /^interest\s+(.+)$/i,
  surcharge: /^surcharge\s+(.+)$/i,
  emi: /^emis\s+(.+)$/i,
  totalDue: /^total amount due\s+(.+)$/i,
  minimumDue: /^min(?:imum)? amount due\s+(.+)$/i,
}
const sliceGroups: Record<string, { bucket: StatementBucket; kind: StatementRowKind }> = {
  spends: { bucket: 'spends', kind: 'purchase' },
  'refunds & repayments': { bucket: 'combinedCredits', kind: 'other-credit' },
  cashback: { bucket: 'cashback', kind: 'cashback' },
  emis: { bucket: 'emi', kind: 'emi' },
  interest: { bucket: 'interest', kind: 'fees' },
  surcharge: { bucket: 'surcharge', kind: 'fees' },
}
function slice(c: Context) {
  printed(c, sliceFields, c.lines[0], c.p[0].method === 'ocr')
  let group: (typeof sliceGroups)[string] | undefined,
    pending: { desc: string; amount: number; page: number } | undefined
  loop: for (let i = 1; i < c.lines.length; i++)
    for (const l of c.lines[i]) {
      const t = l.text
      if (/^(monies|limit details|important information|glossary)$/i.test(t)) break loop
      if (Object.hasOwn(sliceGroups, t.toLowerCase())) {
        if (pending) c.issue('missing-date', pending.page)
        pending = undefined
        group = sliceGroups[t.toLowerCase()]
        continue
      }
      if (!group) continue
      const dateWord = l.words.findIndex((w) => /^\d{1,2}$/.test(w.t)),
        d = leadingDate(
          dateWord >= 0
            ? l.words
                .slice(dateWord)
                .map((w) => w.t)
                .join(' ')
            : t,
        )
      if (d) {
        if (pending) c.row(d, pending.desc, pending.amount, group.kind, group.bucket, pending.page)
        else c.issue('unreadable-row', i + 1)
        pending = undefined
        continue
      }
      const match = /(?:₹|INR)\s*[\d,]+(?:\s*\.\d{1,2})?$/.exec(t)
      if (!match) {
        if (candidateDate.test(t)) c.issue('missing-date', i + 1)
        else if (/(?:₹|INR)\s*\S/i.test(t)) c.issue('unreadable-row', i + 1)
        continue
      }
      if (pending) c.issue('missing-date', pending.page)
      const amount = readAmount(match[0])
      if (!amount || !t.slice(0, match.index).trim()) {
        c.issue('unreadable-row', i + 1)
        pending = undefined
      } else pending = { desc: t.slice(0, match.index), amount: amount.amount, page: i + 1 }
    }
  if (pending) c.issue('missing-date', pending.page)
}
// A school or a club also charges fees. Only wording that a card issuer uses
// for its own charges makes a line a cost of the card.
const issuerFee =
  /\b(?:(?:annual|joining|renewal|membership|late(?: payment)?|over ?limit|processing|cash(?: advance| withdrawal)?|finance|foreclosure|pre-?closure|conversion|redemption|return|bounce|dishonou?r|markup|service|replacement|statement)\s+(?:fees?|charges?)|fees? (?:reversal|waiver)|(?:foreign|forgn|forex|fcy)(?: curr(?:ency)?)?(?: transaction)? (?:markup|fees?))\b/i
const chargeKind = (description: string): StatementRowKind =>
  /\b(?:GST|IGST|CGST|SGST|(?:EM[IL][, ]*)?INT NBR|interest|surcharge)\b/i.test(description) ||
  issuerFee.test(description)
    ? 'fees'
    : /\bEMI[, ]*PRIN\b/i.test(description)
      ? 'emi'
      : 'purchase'
const refundLabel = /\b(?:refund(?:ed)?|reversal|reversed)\b/i
const repaymentLabel =
  /\b(?:PYMT|PAYMENT (?:RECEIVED|THANK YOU|CREDITED|VIA|THROUGH)|BILL PAYMENT|(?:CREDIT CARD|CC) PAYMENT|NET ?BANKING TRANSFER|AUTOPAY)\b/i
function creditKind(description: string, indicator = ''): StatementRowKind {
  const refund = refundLabel.test(description) || /\brefund\b/i.test(indicator)
  const payment = repaymentLabel.test(description) || /\bpayment\b/i.test(indicator)
  const cashback = /\bcashback\b/i.test(description)
  // A description such as UPI PAYMENT REFUND names a refunded purchase:
  // the bare word PAYMENT is not evidence of a card repayment. If two
  // independent labels do conflict, leave the exact credit for review.
  if (Number(refund) + Number(payment) + Number(cashback) !== 1) return 'other-credit'
  return refund ? 'refund' : payment ? 'payment' : 'cashback'
}
const specialKind = (description: string, credit: boolean) =>
  specialStatementRow({ description, direction: credit ? 'credit' : 'charge' })?.kind
const scapiaFields: Partial<Record<StatementField, RegExp>> = {
  previousBalance: /^previous balance\s*(.+)$/i,
  totalCredits: /^payments and refunds\s+(.+)$/i,
  totalDebits: /^transactions\s+(.+)$/i,
  cashWithdrawal: /^cash withdrawal\s+(.+)$/i,
  feesAndInterest: /^fees and interest\s+(.+)$/i,
  totalDue: /^new balance\s+(.+)$/i,
}
export const scapiaMinimumLabel = /\bmin(?:imum)?(?: amount)? due\b/i
/** The minimum is in the payment panel, not the account summary columns.
 * Accept an exact amount beside the label or in its own cell directly below. */
function scapiaMinimum(c: Context) {
  const top = c.lines[0],
    page = c.p[0]
  for (const [at, line] of top.entries()) {
    const label = scapiaMinimumLabel.exec(line.text)
    if (!label) continue
    let offset = 0
    const words = line.words.map((word) => {
      const entry = { word, offset }
      offset += word.t.length + 1
      return entry
    })
    const start = words.findIndex(({ word, offset }) => offset + word.t.length > label.index)
    const end = words.findIndex(({ word, offset }) => offset + word.t.length >= label.index + label[0].length)
    if (start < 0 || end < start) continue
    const labelStart = words[start].word.x0,
      labelEnd = words[end].word
    if (start > 0 && labelStart - words[start - 1].word.x1 < line.h * 1.5) continue // prose, not a field label
    const cellTail = words.slice(end + 1).filter(({ word }) => word.x0 < labelEnd.x1 + page.width * 0.16)
    const tail = [
      labelEnd.t.slice(label.index + label[0].length - words[end].offset),
      ...cellTail.map(({ word }) => word.t),
    ]
      .join(' ')
      .replace(/^\s*[:|]\s*/, '')
      .trim()
    if (tail) {
      c.put('minimumDue', signedSummary(tail, 'minimumDue', page.method === 'ocr'))
      continue
    }
    const next = top[at + 1]
    if (next && next.y - line.y <= line.h * 2.8)
      c.put(
        'minimumDue',
        signedSummary(
          within(next.words, labelStart - 4, labelStart + page.width * 0.19),
          'minimumDue',
          page.method === 'ocr',
        ),
      )
  }
}
type IssuerRow = {
  issuerInstallment?: StatementImportRow['issuerInstallment']
  issuerInstallmentConflict?: true
  date: NonNullable<ReturnType<typeof leadingDate>>
  desc: string
  amount: number
  kind: StatementRowKind
  bucket: 'transactions' | 'emi'
  page: number
  unsignedScan: boolean
  alternate?: number
}
function issuerAmount(
  c: Context,
  p: StatementPage,
  l: Line,
  left: number,
  right: number,
  page: number,
  clean = (text: string) => text,
) {
  const cells = l.words.filter((w) => w.x0 >= left && w.x0 < right)
  const refined = cells.filter((w) => w.ocrAmount !== undefined)
  const evidence = refined[0]?.ocrAmount
  if (refined.length > 1 || evidence === 'ambiguous') {
    c.issue('ambiguous-direction', page)
    return
  }
  const value =
    evidence === 'unreadable'
      ? undefined
      : (evidence ?? readAmount(clean(cells.map((w) => w.t).join(' ')), p.method === 'ocr'))
  if (!value || value.amount <= 0) {
    c.issue('unreadable-row', page)
    return
  }
  // OCR outside an isolated cell can corroborate an explicit mark but cannot
  // establish that the row really had no sign to begin with.
  if (p.method === 'ocr' && !evidence && !value.mark) {
    c.issue('ambiguous-direction', page)
    return
  }
  return value
}
/** Wording of a credit. Without a printed sign it cannot be a charge. */
const creditWording =
  /\b(?:PAYMENT (?:RECEIVED|THANK YOU|CREDITED)|BILL PAYMENT|(?:CREDIT CARD|CC) PAYMENT|PYMT|REFUND(?:ED)?)\b/i
const likelyCredit =
  /\b(?:cash\s*back|(?:card|bill|statement|merchant|reward) credit|reward(?:s| points)? redemption)\b/i
function collectIssuerRow(c: Context, rows: IssuerRow[], row: IssuerRow) {
  const desc = safeDescription(row.desc)
  if (!desc || desc.length > 280) {
    c.issue('unreadable-row', row.page)
    return
  }
  if (rows.length >= MAX_IMPORT_ROWS) throw new LayoutError('too-many-rows')
  rows.push({ ...row, desc })
}
function finishIssuerRows(c: Context, rows: IssuerRow[]) {
  const { totalCredits, totalDebits } = c.data.printed
  const isCredit = (r: IssuerRow) => ['payment', 'refund', 'cashback', 'other-credit'].includes(r.kind)
  const credits = rows.filter(isCredit)
  if (credits.some((r) => r.alternate !== undefined)) {
    // The established green crop expects a printed plus and currency glyph.
    // A full or adjusted-crop reading can also recognize a color-only credit.
    // Never choose an unverified mixture of the two magnitude readings.
    const usualMatches = totalCredits !== undefined && sum(credits.map((r) => r.amount)) === totalCredits
    const alternateMatches =
      totalCredits !== undefined && sum(credits.map((r) => r.alternate ?? r.amount)) === totalCredits
    if (usualMatches === alternateMatches) {
      rows = rows.filter((r) => {
        if (r.alternate === undefined) return true
        c.issue('unreadable-row', r.page)
        return false
      })
    } else if (alternateMatches) rows = rows.map((r) => (r.alternate === undefined ? r : { ...r, amount: r.alternate }))
  }
  // Black is not a debit sign in a scan. A complete set of independently
  // signed credits must exhaust the printed credit subtotal before otherwise
  // unmarked positive rows can be debits. The printed debit subtotal is a
  // separate cross-check; Scapia can leave one printed paise unexplained.
  // No amount is adjusted and that difference still blocks bill proof.
  const hasUnsigned = rows.some((r) => r.unsignedScan)
  const charges = hasUnsigned ? sum(rows.filter((r) => !isCredit(r)).map((r) => r.amount)) : 0
  const creditTotalExhausted =
    hasUnsigned && totalCredits !== undefined && totalCredits === sum(rows.filter(isCredit).map((r) => r.amount))
  const remaining = totalDebits === undefined ? Infinity : totalDebits - charges
  const supportsUnsigned =
    creditTotalExhausted && !c.data.issues.length && remaining >= 0 && remaining <= (c.data.issuer === 'scapia' ? 1 : 0)
  for (const r of rows) {
    if (r.unsignedScan && !supportsUnsigned) {
      c.issue('ambiguous-direction', r.page)
      continue
    }
    c.row(
      r.date,
      r.desc,
      r.amount,
      r.kind,
      r.bucket,
      r.page,
      undefined,
      r.issuerInstallment,
      r.issuerInstallmentConflict,
    )
  }
}

function scapia(c: Context) {
  for (const [key, v] of Object.entries(c.p[0].summary ?? {})) c.put(key as StatementField, v)
  const w = c.p[0].width
  printed(
    c,
    scapiaFields,
    c.lines[0].map((l) => ({ ...l, text: within(l.words, w * 0.4, w * 0.76) })),
    c.p[0].method === 'ocr',
  )
  scapiaMinimum(c)
  const rows: IssuerRow[] = []
  for (let i = 1; i < c.lines.length; i++) {
    const p = c.p[i],
      w = p.width,
      ls = c.lines[i]
    let group: 'transactions' | 'emi' | undefined
    for (const l of ls) {
      if (/your emi transactions/i.test(l.text)) {
        group = 'emi'
        continue
      }
      if (/your transactions/i.test(l.text)) {
        group = 'transactions'
        continue
      }
      if (
        /^(?:reward points|important information|notes|terms and conditions|international transactions)\b/i.test(l.text)
      ) {
        if (/international/i.test(l.text)) c.issue('unsupported-section', i + 1)
        group = undefined
        continue
      }
      if (!group) continue
      const dateColumn = within(l.words, 0, w * 0.28),
        d = leadingDate(dateColumn)
      if (!d) {
        if (candidateDate.test(dateColumn)) c.issue('missing-date', i + 1)
        continue
      }
      const desc = within(l.words, w * 0.28, w * 0.6).trim()
      const indicator = ls
        .filter((a) => Math.abs(a.y - l.y) <= Math.max(3.5, l.h * 0.8))
        .map((a) => within(a.words, w * 0.6, w * 0.69))
        .join(' ')
      if (!desc) {
        c.issue('unreadable-row', i + 1)
        continue
      }
      const m = issuerAmount(c, p, l, w * 0.69, w * 0.82, i + 1)
      if (!m) continue
      const credit = m.mark === 'plus' || m.mark === 'cr',
        unsignedScan = p.method === 'ocr' && !m.mark
      const special = specialKind(desc, credit)
      const creditLabel = /refund|payment/i.test(indicator) || (!special && /bill payment/i.test(desc))
      // Keep the prior conservative sign checks for any actionable fee. Only
      // unresolved counter-movements can bypass them as source evidence.
      if (
        (!special || special === 'fees') &&
        ((creditLabel && !credit) ||
          m.mark === 'minus' ||
          (credit && group === 'emi') ||
          (unsignedScan && likelyCredit.test(desc)))
      ) {
        c.issue('ambiguous-direction', i + 1)
        continue
      }
      const kind = special ?? (group === 'emi' ? 'emi' : credit ? creditKind(desc, indicator) : chargeKind(desc))
      const count =
        kind === 'emi' ? /^(\d{1,3})\s*(?:\/|of)\s*(\d{1,3})$/i.exec(within(l.words, w * 0.82, w * 0.995).trim()) : null
      // The far-right cell is not part of the description or amount. Only a
      // complete ordinal/count in the EMI layout is comparable to a plan.
      const issuerInstallment =
        count && +count[1] >= 1 && +count[1] <= +count[2] && +count[2] <= 360
          ? { index: +count[1], count: +count[2] }
          : undefined
      collectIssuerRow(c, rows, {
        date: d,
        desc,
        amount: m.amount,
        kind,
        bucket: group,
        page: i + 1,
        unsignedScan,
        alternate: credit ? m.alternate : undefined,
        issuerInstallment,
        ...(count && !issuerInstallment && { issuerInstallmentConflict: true }),
      })
    }
  }
  finishIssuerRows(c, rows)
}
const hdfcLabels: Partial<Record<StatementField, RegExp>> = {
  previousBalance: /^previous balance\s*[:|]?\s+(.+)$/i,
  totalCredits: /^(?:total credits|payments(?:\/credits)?|payments\s*&\s*credits)\s*[:|]?\s+(.+)$/i,
  totalDebits: /^(?:total debits|purchases(?:\/debits)?|purchases\s*&\s*debits)\s*[:|]?\s+(.+)$/i,
  totalDue: /^(?:total amount due|total due)\s*[:|]?\s+(.+)$/i,
  minimumDue: /^min(?:imum)?(?: amount)? due\s*[:|]?\s+(.+)$/i,
  financeCharges: /^finance charges\s*[:|]?\s+(.+)$/i,
}
export const hdfcHeader = /\bdate\b.*transaction description.*rewards.*amount/i
const hdfcHeading =
  /^(?:eligible for|reward points|smart emi|emi summary|emi loan details|loan summary|loan details|international transactions|domestic transactions|gst summary|page \d)/i
/** A heading starts at the table's left edge. The same words inside the
 * description column belong to a wrapped transaction. */
export const hdfcTableEnd = (l: Line, xDesc: number) =>
  hdfcHeader.test(l.text) || (hdfcHeading.test(l.text) && l.words[0].x0 < xDesc - l.h)
export function hdfcColumns(p: StatementPage, line: Line) {
  const xDesc = line.words.find((w) => /^transaction$/i.test(w.t))?.x0
  const xRewards = line.words.find((w) => /^rewards$/i.test(w.t))?.x0
  const xAmount = line.words.find((w) => /^amount$/i.test(w.t))?.x0
  const xPI = line.words.find((w) => /^pi$/i.test(w.t))?.x0 ?? p.width * 0.98
  return xDesc !== undefined &&
    xRewards !== undefined &&
    xAmount !== undefined &&
    xDesc < xRewards &&
    xRewards < xAmount &&
    xAmount < xPI
    ? { xDate: line.words[0].x0, xDesc, xRewards, xAmount, xPI }
    : undefined
}
/** Original HDFC files draw the rupee sign with a font whose text is the
 * letter C ("+ C 1,234.00"). Only amount cells of this issuer are read so. */
const hdfcRupee = (text: string) => text.replace(/(^|[+\-−\s])C(?=\s*\d)/g, '$1₹')
/** The amount closes its cell. A wide reward figure can reach into it. */
const lastAmount = /(?:[+\-−]\s*)?₹\s*[\d,]+\.\d{2}(?:\s*(?:CR|DR))?$/i
/** A figure printed in its own cell, directly under the words of its label. */
function stacked(c: Context, label: readonly RegExp[], key: StatementField, clean = (text: string) => text) {
  const page = c.p[0],
    lines = c.lines[0]
  for (const [at, line] of lines.entries())
    for (let i = 0; i + label.length <= line.words.length; i++) {
      if (!label.every((re, k) => re.test(line.words[i + k].t))) continue
      // A figure beside the label was already read, and what is below it is another's.
      if (
        /^\W*(?:₹|INR|C)?\s*[\d,]+\.\d{2}\b/i.test(
          line.words
            .slice(i + label.length)
            .map((w) => w.t)
            .join(' ')
            .replace(/^\([^)]*\)\s*/, ''),
        )
      )
        continue
      const left = line.words[i].x0 - page.width * 0.02,
        right = line.words[i + label.length - 1].x1 + page.width * 0.02
      for (const below of lines.slice(at + 1)) {
        if (below.y - line.y > page.height * 0.06) break
        const text = clean(
          below.words
            .filter((w) => w.x1 > left && w.x0 < right)
            .map((w) => w.t)
            .join(' '),
        )
        // Signs between the cells belong to neither figure.
        const figures = [...text.matchAll(/(?:-\s*)?(?:₹\s*)?[\d,]+\.\d{2}(?:\s*(?:CR|DR)\b)?/gi)],
          value = figures.length === 1 ? signedSummary(figures[0][0], key) : undefined
        if (value === undefined) continue
        c.put(key, value, 1)
        break
      }
    }
}
type LoanColumn = keyof IssuerLoan
const hdfcLoanFields: Record<LoanColumn, RegExp> = {
  reference: /\b(?:loan|emi)\s*(?:a\/?c\s*)?(?:number|n[ou](?:mber)?\.?|nbr\.?|id|ref(?:erence)?\.?)(?=\s|[:|/#]|$)/i,
  original:
    /\b(?:original\s+(?:booking\s+|booked\s+|loan\s+)?amount|(?:loan|booked|booking|disbursed)\s+(?:principal\s+)?amount|financed\s+principal)\b/i,
  months: /\b(?:(?:original|loan|total|emi)\s+)?(?:tenure|term|(?:no\.?\s+of\s+)?instal(?:l)?ments)\b/i,
  rateBps: /\b(?:(?:annual(?:ized)?|loan|nominal)\s+)?(?:interest\s+rate|rate\s+of\s+interest|apr)\b/i,
  remaining:
    /\b(?:(?:principal|loan)\s+(?:outstanding|balance)|(?:outstanding|balance|remaining)\s+(?:loan\s+)?principal|outstanding\s+(?:loan\s+)?(?:amount|balance))\b/i,
}
function hdfcLoanColumns(line: Line) {
  const cells = (Object.keys(hdfcLoanFields) as LoanColumn[])
    .flatMap((k) => {
      const m = hdfcLoanFields[k].exec(line.text)
      if (!m || (k === 'months' && /\b(?:remaining|pending|balance|paid)\s*$/i.test(line.text.slice(0, m.index))))
        return []
      const word = wordAt(line, m.index)
      return word ? [{ key: k, x: word.x0 }] : []
    })
    .sort((a, b) => a.x - b.x)
  return cells.length === 5 && new Set(cells.map((x) => x.x)).size === 5 ? cells : undefined
}
function unsignedLoanFigure(text: string, method: StatementPage['method']) {
  const parsed = readAmount(hdfcRupee(text), method === 'ocr')
  return parsed?.mark === '' ? parsed.amount : undefined
}
/** A positively identified native loan table is separate from billed transaction
 * rows. Never backfill a missing term from an amount, narration or default. */
function hdfcLoans(c: Context): IssuerLoan[] {
  const full = new Map<string, IssuerLoan>(),
    conflicts = new Set<string>()
  for (const [i, lines] of c.lines.entries()) {
    const p = c.p[i]
    for (const [at, line] of lines.entries()) {
      const cols = hdfcLoanColumns(line)
      if (!cols) continue
      for (const body of lines.slice(at + 1)) {
        if (hdfcHeader.test(body.text) || hdfcHeading.test(body.text) || hdfcLoanColumns(body)) break
        // Loan summaries can wrap before the first data row in PDF text.
        if (body.y - line.y > p.height * 0.26) break
        const value = Object.fromEntries(
          cols.map(({ key, x }, n) => [
            key,
            within(
              body.words,
              x - p.width * 0.012,
              n < cols.length - 1 ? cols[n + 1].x - p.width * 0.012 : p.width,
            ).trim(),
          ]),
        ) as Record<LoanColumn, string>
        const reference = canonicalIssuerReference(value.reference)
        const original = unsignedLoanFigure(value.original, p.method),
          remaining = unsignedLoanFigure(value.remaining, p.method)
        const term = /^(\d{1,3})(?:\s*(?:MONTHS?|MOS?\.?|M))?$/i.exec(value.months)
        const rate = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%?(?:\s*(?:P\.?\s*A\.?|PER ANNUM))?$/i.exec(value.rateBps)
        if (
          !reference ||
          original === undefined ||
          remaining === undefined ||
          original <= 0 ||
          remaining > original ||
          !term ||
          !rate
        )
          continue
        const months = +term[1],
          rateBps = 100 * +rate[1] + Number((rate[2] ?? '').padEnd(2, '0'))
        if (months < 1 || months > 360 || rateBps > 15_000 || conflicts.has(reference)) continue
        const found = { reference, original, months, rateBps, remaining },
          previous = full.get(reference)
        if (
          previous &&
          (previous.original !== original ||
            previous.months !== months ||
            previous.rateBps !== rateBps ||
            previous.remaining !== remaining)
        ) {
          conflicts.add(reference)
          full.delete(reference)
        } else if (!previous && full.size < MAX_IMPORT_ROWS) full.set(reference, found)
      }
    }
  }
  return [...full.values()]
}
function hdfc(c: Context) {
  for (const [key, v] of Object.entries(c.p[0].summary ?? {})) c.put(key as StatementField, v)
  printed(c, hdfcLabels, c.lines[0], c.p[0].method === 'ocr')
  if (c.p[0].method === 'text')
    for (const [key, label] of Object.entries({
      previousBalance: [/^previous$/i, /^statement$/i, /^dues$/i],
      totalCredits: [/^payments\/credits$/i],
      totalDebits: [/^purchases\/debits?$/i],
      financeCharges: [/^finance$/i, /^charges$/i],
      totalDue: [/^total$/i, /^amount$/i, /^due$/i],
      minimumDue: [/^minimum$/i, /^due$/i],
    } satisfies Partial<Record<StatementField, RegExp[]>>))
      stacked(c, label, key as StatementField, hdfcRupee)
  const rows: IssuerRow[] = []
  let foreign = false
  for (let i = 0; i < c.lines.length; i++) {
    const p = c.p[i],
      ls = c.lines[i]
    for (const [at, h] of ls.entries()) {
      if (!hdfcHeader.test(h.text)) continue
      // Foreign tables are never treated as INR by reusing the preceding layout.
      const section = ls
        .slice(Math.max(0, at - 5), at)
        .findLast((l) => /^(domestic|international)\s+transactions/i.test(l.text))
      // A table that goes on to the next page repeats only its column headings.
      if (section) foreign = /^international/i.test(section.text)
      if (foreign || isForeign.test(h.text)) {
        c.issue('unsupported-section', i + 1)
        continue
      }
      const cols = hdfcColumns(p, h)
      if (!cols) {
        c.issue('unsupported-section', i + 1)
        continue
      }
      const { xDate, xDesc, xRewards, xAmount, xPI } = cols
      const ending = ls.findIndex((l, j) => j > at && hdfcTableEnd(l, cols.xDesc))
      const body = ls.slice(at + 1, ending < 0 ? undefined : ending),
        dateOfLine = (l: Line) => within(l.words, xDate - p.width * 0.008, xDesc)
      const dated = body.filter((l) => leadingDate(dateOfLine(l)))
      if (body.some((l) => candidateDate.test(dateOfLine(l)) && !leadingDate(dateOfLine(l))))
        c.issue('missing-date', i + 1)
      for (const [j, l] of dated.entries()) {
        const d = leadingDate(dateOfLine(l))!
        const low = j ? (dated[j - 1].y + l.y) / 2 : l.y - l.h * 2,
          high = j + 1 < dated.length ? (l.y + dated[j + 1].y) / 2 : l.y + l.h * 1.6
        const desc = body
          .filter((a) => a.y >= low && a.y < high && !/CKYC/i.test(a.text))
          .map((a) => within(a.words, xDesc - p.width * 0.005, xRewards - p.width * 0.015))
          .join(' ')
          .trim()
        if (!desc) {
          c.issue('unreadable-row', i + 1)
          continue
        }
        const m = issuerAmount(
          c,
          p,
          l,
          xAmount - p.width * 0.075,
          xPI - p.width * 0.003,
          i + 1,
          p.method === 'text' ? (text) => lastAmount.exec(hdfcRupee(text))?.[0] ?? text : undefined,
        )
        if (!m) continue
        const credit = m.mark === 'plus' || m.mark === 'cr',
          unsignedScan = p.method === 'ocr' && !m.mark
        const special = specialKind(desc, credit)
        if (
          ((!special || special === 'fees') && m.mark === 'minus') ||
          (!special && !credit && (creditWording.test(desc) || (unsignedScan && likelyCredit.test(desc))))
        ) {
          c.issue('ambiguous-direction', i + 1)
          continue
        }
        collectIssuerRow(c, rows, {
          date: d,
          desc,
          amount: m.amount,
          kind:
            special ??
            (credit
              ? creditKind(desc)
              : /^\s*(?:SMART\s*)?EM[IL]\s*[,/ -]*\s*PRIN(?:CIPAL)?\b/i.test(desc) &&
                  (/^\s*(?:SMART\s*)?EMI\b/i.test(desc) ||
                    /\b(?:NBR|LOAN)\b\s*[:#=-]?\s*[A-Z0-9]+|\d{1,3}\s*\/\s*\d{1,3}\b/i.test(desc))
                ? 'emi'
                : chargeKind(desc)),
          bucket: 'transactions',
          page: i + 1,
          unsignedScan,
          alternate: credit ? m.alternate : undefined,
        })
      }
    }
  }
  finishIssuerRows(c, rows)
  const loans = hdfcLoans(c)
  if (loans.length) c.data.issuerLoans = loans
}
const spelledSide = (s: string) => s.replace(/(\d)\s*([CD])\.?$/i, '$1 $2R')
const genericHeading = /\b(?:credit card (?:account )?statement|statement of credit card)\b/i
const genericHeader = /\bdate\b.*\b(?:description|particulars|merchant|narration)\b.*\b(?:amount|debit|credit)\b/i
function generic(c: Context, declaredInr: boolean) {
  for (const l of c.lines[0])
    for (const label of Object.values(hdfcLabels)) {
      const m = label.exec(l.text)
      if (m && isForeign.test(m[1])) throw new LayoutError('unsupported')
    }
  printed(c, hdfcLabels, c.lines[0], c.p[0].method === 'ocr')
  for (let i = 0; i < c.lines.length; i++) {
    const p = c.p[i],
      ls = c.lines[i],
      ocr = p.method === 'ocr'
    let cols:
      | { start: number; desc: number; first: number; second?: number; firstDebit?: boolean; explicitDebit: boolean }
      | undefined
    for (const l of ls) {
      if (genericHeader.test(l.text)) {
        cols = undefined
        const col = (re: RegExp) => l.words.find((w) => re.test(w.t))?.x0,
          a = col(/^(?:description|particulars|merchant|narration)$/i),
          debit = col(/^debit$/i),
          credit = col(/^credit$/i),
          xAmount = col(/^amount$/i)
        const first = debit !== undefined && credit !== undefined ? Math.min(debit, credit) : xAmount
        // Unlike recognized domestic issuer tables, a generic table cannot
        // inherit currency from the selected card or merely from its shape.
        if (isForeign.test(l.text) || (!declaredInr && !isInr.test(l.text))) throw new LayoutError('unsupported')
        if (
          a !== undefined &&
          first !== undefined &&
          first > a &&
          !/\b(?:posting|posted|value)\s+date\b/i.test(l.text)
        ) {
          const tolerance = Math.min(p.width * 0.018, 10),
            start = l.words[0].x0 - tolerance
          cols = {
            start,
            desc: a - tolerance,
            first: first - tolerance,
            ...(debit !== undefined &&
              credit !== undefined && { second: Math.max(debit, credit) - tolerance, firstDebit: debit < credit }),
            explicitDebit: isInr.test(l.text),
          }
        } else c.issue('unsupported-section', i + 1)
        continue
      }
      if (
        /^(?:total|balance|minimum amount due|reward points|important information|terms and conditions|page )\b/i.test(
          l.text,
        )
      ) {
        cols = undefined
        continue
      }
      if (!cols) continue
      const left = within(l.words, cols.start, cols.desc),
        d = leadingDate(left)
      if (!d) {
        if (candidateDate.test(left)) c.issue('missing-date', i + 1)
        continue
      }
      let desc = within(l.words, cols.desc, cols.first).trim()
      // CR or DR can stand in a column of its own between the two.
      const side = /\s(CR|DR)\.?$/i.exec(desc)?.[1].toLowerCase() as 'cr' | 'dr' | undefined
      if (side) desc = desc.replace(/\s(?:CR|DR)\.?$/i, '')
      const first = spelledSide(within(l.words, cols.first, cols.second ?? p.width + 1)),
        second = cols.second === undefined ? '' : within(l.words, cols.second, p.width + 1)
      if (isForeign.test(first) || isForeign.test(second)) throw new LayoutError('unsupported')
      let v = readAmount(first, ocr),
        credit: boolean
      if (cols.second !== undefined) {
        if (blankAmount(first) === blankAmount(second)) {
          c.issue('ambiguous-direction', i + 1)
          continue
        }
        const left = !blankAmount(first)
        if (!left) v = readAmount(second, ocr)
        credit = left ? !cols.firstDebit : Boolean(cols.firstDebit)
        if (v?.mark && v.mark !== (credit ? 'cr' : 'dr')) {
          c.issue('ambiguous-direction', i + 1)
          continue
        }
      } else {
        if (!v) {
          c.issue('unreadable-row', i + 1)
          continue
        }
        if (side && v.mark && v.mark !== side) {
          c.issue('ambiguous-direction', i + 1)
          continue
        }
        const mark = v.mark || side
        if (
          mark === 'minus' ||
          (!mark && (!cols.explicitDebit || creditWording.test(desc) || likelyCredit.test(desc)))
        ) {
          c.issue('ambiguous-direction', i + 1)
          continue
        }
        credit = mark === 'plus' || mark === 'cr'
      }
      if (!v || !desc) {
        c.issue('unreadable-row', i + 1)
        continue
      }
      c.row(
        d,
        desc,
        v.amount,
        specialKind(desc, credit) ?? (credit ? creditKind(desc) : chargeKind(desc)),
        'transactions',
        i + 1,
      )
    }
  }
}
const sbiHeader = /\bdate\b.*\btransaction details\b.*\bamount\b/i
const sbiEnd =
  /^(?:savings and benefits|transactions highlighted|important (?:information|messages|notes)|schedule of charges|shop\s*&\s*smile|reward (?:points )?summary)/i
/** Billed lines end in C or D. M marks a purchase that moved to an EMI: it is
 * printed for information and is not in the totals. */
const sbiRow = /^(.*?)\s*([+\-−–]\s*)?(?:₹\s*)?([\d,]+\.\d{2})\s*(CR|DR|[CDM])?$/i
/** Taxes and markup can follow a purchase without a date of their own. */
const sbiUndatedFee = /^(?:FORGN|FOREIGN|IGST|CGST|SGST|UTGST|DCC|FINANCE|LATE|ANNUAL|RENEWAL|FEE|INTEREST)\b/i
const sbiCell = /([-−–]\s*)?(?:₹\s*)?(?:(\d[\d,]*\.\d{2})|(?<![\d.,])(?:0|NIL)(?![\d.,]))(\s*CR?\b)?/gi
/** SBI Card prints purchases and its own charges as two subtotals, and lists
 * both as rows, so their sum is the total to check the charges against. The
 * figures are used only when they add up to the printed outstanding balance,
 * which also settles what an empty cell or a sign between two cells means. */
function sbiSummary(c: Context) {
  const lines = c.lines[0]
  for (const [at, line] of lines.entries()) {
    if (!/\bprevious balance\b/i.test(line.text)) continue
    const labels = lines
      .slice(Math.max(0, at - 2), at + 3)
      .map((l) => l.text)
      .join(' ')
    if (!/payments/i.test(labels) || !/purchases/i.test(labels) || !/outstanding/i.test(labels)) continue
    for (const below of lines.slice(at + 1, at + 6)) {
      const cells = [...below.text.matchAll(sbiCell)].map((m) => ({
        amount: m[2] ? readAmount(m[2])?.amount : 0,
        minus: Boolean(m[1]),
        cr: Boolean(m[3]),
      }))
      if (cells.length < 4 || cells.length > 5 || cells.some((x) => x.amount === undefined)) continue
      const amounts = cells.map((x) => x.amount!),
        middle = amounts.slice(1, -1),
        first = cells[0],
        last = cells.at(-1)!
      const before = first.minus || first.cr ? -amounts[0] : amounts[0],
        total = last.minus || last.cr ? -amounts.at(-1)! : amounts.at(-1)!
      const fits = (credits: number, debits: number) =>
        sum([before, -credits, debits]) === total ? { credits, debits } : undefined
      const found = fits(middle[0], sum(middle.slice(1))) ?? (middle.length === 2 ? fits(0, sum(middle)) : undefined)
      if (!found) {
        c.issue('summary-relationship', 1)
        return
      }
      c.put('previousBalance', before)
      c.put('totalCredits', found.credits)
      c.put('totalDebits', found.debits)
      return
    }
  }
}
const sbiLabels: Partial<Record<StatementField, RegExp>> = {
  totalDue: /^\*{0,2}total amount due\s*(?:\([^)]*\))?\s*[:|]?\s*([\d,]+\.\d{2}.*)$/i,
  minimumDue: /^\*{0,2}minimum amount due\s*(?:\([^)]*\))?\s*[:|]?\s*([\d,]+\.\d{2}.*)$/i,
}
/** The dates stand above the transactions, on any page. */
const sbiPeriods = (c: Context) =>
  c.lines.flatMap((ls, i) =>
    ls.flatMap((l) => {
      const m = /statement\s+period\s*[:|]?\s*(.+)$/i.exec(l.text),
        first = m && leadingDate(m[1]),
        then = first && leadingDate(first.rest.replace(/^(?:to|through)\s+/i, ''))
      return first && then ? [{ start: first.day, close: then.day, page: i + 1 }] : []
    }),
  )
function sbi(c: Context) {
  sbiSummary(c)
  // Each figure stands beside its label or in the cell under it.
  printed(c, sbiLabels, c.lines[0], c.p[0].method === 'ocr')
  stacked(c, [/^\**total$/i, /^amount$/i, /^due$/i], 'totalDue')
  stacked(c, [/^\**minimum$/i, /^amount$/i, /^due$/i], 'minimumDue')
  // Undated lines need the close. Two different ones settle nothing.
  const closes = new Set(sbiPeriods(c).map((x) => x.close)),
    close = closes.size === 1 ? [...closes][0] : undefined
  let bounds: { left: number; right: number } | undefined,
    foreign = false
  for (const [i, ls] of c.lines.entries()) {
    const p = c.p[i]
    let before = ''
    for (const l of ls) {
      const section = /^(domestic|international)\s+transactions?\b/i.exec(l.text)
      if (section) foreign = /^i/i.test(section[1])
      if (sbiHeader.test(l.text)) {
        const date = l.words.find((w) => /\bdate\b/i.test(w.t)),
          amount = l.words.findLast((w) => /\bamount\b/i.test(w.t))
        before = ''
        bounds = undefined
        if (!date || !amount || isForeign.test(l.text) || (foreign && !isInr.test(l.text))) {
          c.issue('unsupported-section', i + 1)
          continue
        }
        bounds = { left: date.x0 - p.width * 0.03, right: amount.x1 + p.width * 0.16 }
        continue
      }
      if (!bounds) continue
      const text = l.words
        .filter((w) => w.x0 >= bounds!.left && w.x1 <= bounds!.right)
        .map((w) => w.t)
        .join(' ')
        .trim()
      if (sbiEnd.test(text)) {
        bounds = undefined
        continue
      }
      if (!text || /statement\s+period/i.test(text) || /^transactions for\b/i.test(text)) {
        before = ''
        continue
      }
      const d = leadingDate(text),
        row = sbiRow.exec(d?.rest ?? text)
      // The name of an undated charge can stand on the line above its amount.
      const undated = !d && row && (sbiUndatedFee.test(text) || (!row[1].trim() && sbiUndatedFee.test(before)))
      if (!d && !undated) {
        if (candidateDate.test(text) && row) c.issue('missing-date', i + 1)
        before = text
        continue
      }
      if (!row) {
        c.issue('unreadable-row', i + 1)
        before = ''
        continue
      }
      const [, own, sign, figure, letter] = row,
        side = letter?.toUpperCase()[0]
      if (side === 'M') {
        before = ''
        continue
      }
      const on = d ?? (close ? { day: close, rest: '' } : undefined),
        desc = own.trim() || before,
        amount = readAmount(figure)
      before = ''
      if (!on) {
        c.issue('missing-date', i + 1)
        continue
      }
      if (!amount || !desc) {
        c.issue('unreadable-row', i + 1)
        continue
      }
      // Older layouts leave the letter off a charge. Never off a credit, and a
      // scan can lose any letter. A sign beside the figure is not this layout's.
      if (sign || (!side && (p.method === 'ocr' || creditWording.test(desc) || likelyCredit.test(desc)))) {
        c.issue('ambiguous-direction', i + 1)
        continue
      }
      const credit = side === 'C'
      c.row(
        on,
        desc,
        amount.amount,
        specialKind(desc, credit) ?? (credit ? creditKind(desc) : !d ? 'fees' : chargeKind(desc)),
        'transactions',
        i + 1,
      )
    }
  }
}
/** The last two to four digits of the masked card number on the first page.
 * It only helps to notice a statement for another card and is not saved. */
export function printedCardEnding(pages: StatementPage[]) {
  const found = new Set<string>()
  // The characters can be drawn one by one, so spaces carry no meaning here.
  for (const l of pages[0] ? pageLines(pages[0]) : [])
    for (const m of l.text.matchAll(/(?<![\w*•])(?:[\dX*•][ -]?){11,18}[\dX*•](?![\w*•@])/gi)) {
      const end = /[X*•]{4}[\dX*•]*?[X*•](\d{2,4})$|[X*•]{4}(\d{2,4})$/i.exec(m[0].replace(/[ -]/g, ''))
      if (end) found.add(end[1] ?? end[2])
    }
  return found.size === 1 ? [...found][0] : undefined
}
export class LayoutError extends Error {
  constructor(readonly code: 'unsupported' | 'no-rows' | 'too-many-rows') {
    super(code)
  }
}
export function parseStatementPages(pages: StatementPage[]): ParsedStatement {
  const lines = pages.map(pageLines),
    first = lines[0] ?? []
  const issuer: StatementIssuer | undefined =
    has(first, /^statement summary$/i) && has(first, /^credit card statement$/i)
      ? 'slice'
      : has(first, /\bscapia\b/i) &&
          has(first, /account summary/i) &&
          lines.slice(1).some((l) => has(l, /your transactions/i))
        ? 'scapia'
        : lines.some((l) => has(l, /hdfc bank|upi rupay credit card statement/i)) &&
            lines.some((l) => has(l, hdfcHeader))
          ? 'hdfc'
          : lines.some((l) => has(l, /\bSBI\s*Cards?\b/i)) && lines.some((l) => has(l, sbiHeader))
            ? 'sbi'
            : has(first, genericHeading) && lines.some((l) => has(l, genericHeader))
              ? 'generic-inr'
              : undefined
  if (!issuer) throw new LayoutError('unsupported')
  const c = context(issuer, pages, lines)
  const declaredInr = currencyDeclaration(lines)
  const readers = { slice, hdfc, scapia, sbi }
  if (issuer === 'generic-inr') generic(c, declaredInr)
  else readers[issuer](c)
  period(c)
  if (!c.data.rows.length) throw new LayoutError('no-rows')
  validateParsedStatement(c.data)
  return c.data
}
