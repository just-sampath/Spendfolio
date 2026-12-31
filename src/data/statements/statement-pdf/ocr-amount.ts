import { readAmount } from './layout'
import type { OcrRowAmount, ReadAmount } from './layout'

type Mark = Exclude<ReadAmount['mark'], ''>
const currency = '₹|INR|Rs\\.?|[%¥=@€X]'
// A clean template amount has two printed decimals. X is a known OCR
// reading of the rupee glyph, only in these issuer-specific amount cells.
const rowText = new RegExp(
  '^([+\\-])?\\s*(?:(' + currency + ')\\s*)?([+\\-])?\\s*(\\d[\\d,]*\\s*\\.\\s*\\d{2})\\s*(C\\s*R|D\\s*R)?\\.?$',
  'i',
)
// A lone unknown glyph in the currency slot can still frame a numeric
// pass. It is not an OCR sign cue and cannot make a row a debit by itself.
const glyphPrefix = /^([+\-])?\s*[₹%¥=@€?\p{L}]\s*([+\-])?$/iu

export function observeOcrAmount(raw: string) {
  const text = raw.trim().replace(/[−–]/g, '-')
  const prefix = text.match(/^\D*/)?.[0] ?? '',
    tail = text.match(/\D*$/)?.[0] ?? ''
  const match = rowText.exec(text)
  const amount = match ? readAmount(match[4].replace(/\s*\.\s*/, '.'))?.amount : undefined
  // Sign cues survive even if the number or currency glyph needs another
  // reading. These are only from the bounded amount cell, not the narration.
  const marks: Mark[] = [...(prefix.match(/[+\-]/g) ?? [])].map((x) => (x === '+' ? 'plus' : 'minus'))
  const suffix = /^\s*(C\s*R|D\s*R)\.?\s*$/i.exec(tail)
  if (suffix) marks.push(/^c/i.test(suffix[1]) ? 'cr' : 'dr')
  const glyph = glyphPrefix.exec(prefix)
  const prefixGlyphs = glyph ? 1 + Number(Boolean(glyph[1])) + Number(Boolean(glyph[2])) : undefined
  const unclear = /[()]/.test(text) || Boolean(/\d/.test(text) && tail.trim() !== '' && tail.trim() !== '.' && !suffix)
  // A crop containing a separated currency glyph and only numeral shapes
  // can attest an unmarked cell even if full OCR garbled decimal grouping.
  const unmarkedShape = marks.length === 0 && prefixGlyphs === 1 && /^[\d,.\s]+$/.test(text.slice(prefix.length))
  return { amount, marks, unclear, prefixGlyphs, unmarkedShape }
}
type Observation = ReturnType<typeof observeOcrAmount>
/** A balance can be printed as a credit. Then a sign stands before the digits
 * too, and the digit-only pass must start after it and agree with the full
 * reading. Otherwise the balance stays unread. */
export function balanceSign(raw: string) {
  const seen = observeOcrAmount(raw),
    negative = seen.marks.includes('minus') || seen.marks.includes('cr')
  return {
    negative,
    prefix: negative ? (seen.prefixGlyphs ?? 1) : 1,
    agrees: (digits: number) => !negative || seen.amount === digits,
  }
}
export function numeralsPrefix(isolated: Observation, coarse: Observation) {
  return Math.max(isolated.prefixGlyphs ?? 0, coarse.prefixGlyphs ?? 0) || undefined
}
export function resolveOcrAmount(
  isolated: Observation,
  coarse: Observation,
  green: boolean,
  legacy?: number,
  framed?: number,
): OcrRowAmount {
  const marks = [...isolated.marks, ...coarse.marks]
  const plus = marks.includes('cr') || marks.includes('plus')
  const minus = marks.includes('dr') || marks.includes('minus')
  if (minus && (plus || green)) return 'ambiguous'

  const { amount: a } = isolated,
    { amount: b } = coarse
  const direct = a !== undefined && b !== undefined && a !== b ? undefined : (a ?? b)
  const corroborated = legacy !== undefined && (legacy === a || legacy === b)
  // Keep the established issuer crop for green and unmarked amounts.
  // In a green-only cell without a printed plus, a separately framed or
  // direct reading may be better. Keep both for the printed-credit check.
  const amount =
    green || !marks.length ? (legacy ?? framed ?? direct) : (framed ?? direct ?? (corroborated ? legacy : undefined))
  const alternate = green ? (framed ?? direct) : undefined
  // A full-cell read must positively see an unmarked amount. A faint or
  // partial trailing glyph cannot be silently treated as an absent sign.
  if (
    isolated.unclear ||
    (!marks.length &&
      (coarse.unclear ||
        (a === undefined && !(isolated.unmarkedShape && (legacy !== undefined || framed !== undefined)))))
  )
    return 'ambiguous'
  if (amount === undefined) return 'unreadable'
  const mark = marks.includes('cr') ? 'cr' : plus || green ? 'plus' : marks.includes('dr') ? 'dr' : minus ? 'minus' : ''
  return { amount, mark, ...(alternate !== undefined && alternate !== amount && { alternate }) }
}
