import { createWorker, OEM, PSM } from 'tesseract.js'
import type { Page as OCRPage, Worker as OCRWorker } from 'tesseract.js'
import { simd } from 'wasm-feature-detect'
import {
  hdfcColumns,
  hdfcDueDates,
  hdfcDuePanel,
  hdfcHeader,
  hdfcTableEnd,
  leadingDate,
  MAX_PAGE_WORDS,
  pageLines,
  readAmount,
  scapiaCycleDates,
  scapiaCyclePanel,
  scapiaMinimumLabel,
  within,
} from './layout'
import type { OcrRowAmount, StatementPage, Word } from './layout'
import { balanceSign, numeralsPrefix, observeOcrAmount, resolveOcrAmount } from './ocr-amount'
import type { ParsedStatement, StatementField } from '../../../domain/statements/statement-import'

/** OCR engines and language data are files of this build, never URLs from a PDF. */
export const readerRoot = () => new URL('./statement-reader-v1/', window.location.href)
const absoluteAsset = (path: string) => {
  const url = new URL(path, window.location.href)
  if (url.origin !== window.location.origin) throw new Error('reader asset origin')
  return url.href
}
export async function openOCR() {
  const root = readerRoot(),
    fast = await simd().catch(() => false)
  return createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: absoluteAsset(new URL('ocr-worker.js', root).href),
    corePath: absoluteAsset(new URL(fast ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js', root).href),
    langPath: root.href,
    workerBlobURL: false,
    cacheMethod: 'none',
    gzip: true,
    logger: () => {},
    errorHandler: () => {},
  })
}
function crop(source: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number, invert = false) {
  const x = Math.max(0, Math.floor(x0)),
    y = Math.max(0, Math.floor(y0))
  const w = Math.min(source.width, Math.ceil(x1)) - x,
    h = Math.min(source.height, Math.ceil(y1)) - y
  if (w <= 0 || h <= 0) return
  const c = document.createElement('canvas')
  c.width = w + 16
  c.height = h + 16
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('canvas unavailable')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(source, x, y, w, h, 8, 8, w, h)
  if (invert) {
    const im = ctx.getImageData(8, 8, w, h)
    for (let j = 0; j < im.data.length; j += 4) {
      const light = (im.data[j] + im.data[j + 1] + im.data[j + 2]) / 3 > 150
      im.data[j] = im.data[j + 1] = im.data[j + 2] = light ? 0 : 255
    }
    ctx.putImageData(im, 8, 8)
  }
  return c
}
const free = (canvas: HTMLCanvasElement | undefined) => {
  if (canvas) canvas.width = canvas.height = 0
}
function wordsFrom(data: OCRPage, scale: number, offsetX = 0, offsetY = 0) {
  const words: Word[] = []
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const w of l.words) {
          const { x0, y0, x1, y1 } = w.bbox
          const t = w.text.trim()
          if (t && t.length <= 400 && [x0, y0, x1, y1].every(Number.isFinite))
            words.push({
              t,
              x0: (x0 + offsetX) / scale,
              x1: (x1 + offsetX) / scale,
              y: (y1 + offsetY) / scale,
              h: (y1 - y0) / scale,
            })
          if (words.length > MAX_PAGE_WORDS) throw new Error('statement word limit')
        }
  return words
}
async function recognize(source: HTMLCanvasElement, worker: OCRWorker, psm: PSM, whitelist = '', blocks = false) {
  await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: whitelist })
  return (await worker.recognize(source, {}, { text: true, blocks })).data
}
async function region(
  source: HTMLCanvasElement,
  worker: OCRWorker,
  scale: number,
  box: number[],
  mode = PSM.SINGLE_BLOCK,
  invert = false,
) {
  const [x, y, r, b] = [box[0] * source.width, box[1] * source.height, box[2] * source.width, box[3] * source.height]
  const cell = crop(source, x, y, r, b, invert)
  if (!cell) return []
  try {
    return wordsFrom(
      await recognize(cell, worker, mode, '', true),
      scale,
      Math.max(0, Math.floor(x)) - 8,
      Math.max(0, Math.floor(y)) - 8,
    )
  } finally {
    free(cell)
  }
}
function ink(canvas: HTMLCanvasElement, predicate: (r: number, g: number, b: number) => boolean) {
  const { width: w, height: h } = canvas,
    ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const pixels = ctx.getImageData(0, 0, w, h).data,
    cols = new Uint16Array(w)
  let green = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4,
        r = pixels[j],
        g = pixels[j + 1],
        b = pixels[j + 2]
      if (g > r + 35 && g > b + 25) green++
      if (predicate(r, g, b)) cols[x]++
    }
  const runs: [number, number][] = []
  let a = -1
  for (let x = 0; x <= w; x++) {
    if (cols[x] > 0 && a < 0) a = x
    if ((x === w || !cols[x]) && a >= 0) {
      runs.push([a, x])
      a = -1
    }
  }
  return { runs, green: green > 10 }
}
const onlyDigits = '0123456789,.'
/** Currency signs get separated visually, not by altering recognized numbers.
 * These crops are restricted to a recognized issuer template and validated
 * label/header geometry. Unrecognized or merged signs are left to the text pass. */
async function recognizeDigits(worker: OCRWorker, cell: HTMLCanvasElement, prefix: number, forRow = false) {
  const { runs } = ink(
    cell,
    forRow
      ? (r, g, b) => Math.min(r, g, b) < 145 && Math.max(r, g, b) < 248
      : (r, g, b) => Math.min(r, g, b) < 205 && Math.max(r, g, b) < 250,
  )
  if (runs.length < prefix + 3 || runs[prefix][0] - runs[prefix - 1][1] < 1) return
  const digits = crop(
    cell,
    runs[prefix][0] - 1,
    forRow ? 4 : 0,
    cell.width - (forRow ? 5 : 0),
    cell.height - (forRow ? 4 : 0),
  )
  if (!digits) return
  try {
    const data = await recognize(digits, worker, PSM.SINGLE_LINE, onlyDigits)
    // These boxes and rows visibly print two decimals. Reject chopped crops and
    // never pad an OCR reading of, for example, 1350 where 13.50 was printed.
    if (!/^[\d,]+\.\d{2}$/.test(data.text.trim())) return
    return readAmount(data.text)?.amount
  } finally {
    free(digits)
  }
}
const scapiaBoxes: Partial<Record<StatementField, number[]>> = {
  previousBalance: [0.64, 0.177, 0.738, 0.196],
  totalCredits: [0.64, 0.201, 0.738, 0.221],
  totalDebits: [0.64, 0.225, 0.738, 0.244],
  cashWithdrawal: [0.64, 0.249, 0.738, 0.268],
  feesAndInterest: [0.64, 0.272, 0.738, 0.292],
  totalDue: [0.64, 0.309, 0.738, 0.331],
  minimumDue: [0.15, 0.169, 0.275, 0.19],
}
const hdfcBoxes: Partial<Record<StatementField, number[]>> = {
  previousBalance: [0.066, 0.282, 0.205, 0.305],
  totalCredits: [0.245, 0.282, 0.38, 0.305],
  totalDebits: [0.416, 0.282, 0.547, 0.305],
  financeCharges: [0.6, 0.282, 0.69, 0.305],
  totalDue: [0.744, 0.278, 0.936, 0.304],
  minimumDue: [0.744, 0.338, 0.847, 0.358],
}
async function summary(source: HTMLCanvasElement, worker: OCRWorker, issuer: 'hdfc' | 'scapia', check: () => void) {
  const out: ParsedStatement['printed'] = {}
  const hdfc = issuer === 'hdfc'
  const labels = await region(
    source,
    worker,
    1,
    hdfc ? [0.045, 0.245, 0.96, 0.277] : [0.43, 0.168, 0.64, 0.3],
    PSM.SINGLE_BLOCK,
    hdfc,
  )
  const sig = labels.map((w) => w.t).join(' ')
  if (
    !/previous/i.test(sig) ||
    !/payments/i.test(sig) ||
    !/purchases|transactions/i.test(sig) ||
    !/finance|fees/i.test(sig)
  )
    return out
  for (const [key, b] of Object.entries(hdfc ? hdfcBoxes : scapiaBoxes)) {
    check()
    if (!hdfc && key === 'minimumDue') {
      const minimumLabels = await region(source, worker, 1, [0.11, 0.125, 0.36, 0.192], PSM.SINGLE_BLOCK)
      if (!scapiaMinimumLabel.test(minimumLabels.map((w) => w.t).join(' '))) continue
    }
    const c = crop(source, b[0] * source.width, b[1] * source.height, b[2] * source.width, b[3] * source.height, hdfc)
    if (!c) continue
    try {
      const k = key as StatementField,
        operators = ['totalCredits', 'totalDebits', 'cashWithdrawal', 'feesAndInterest']
      // Read an independently printed sign for a balance. When no usual sign
      // fits, leave the field unknown rather than assuming a credit or charge.
      const raw = (await recognize(c, worker, PSM.SINGLE_LINE)).text.trim()
      const signed = k === 'previousBalance' || k === 'totalDue',
        balance = balanceSign(raw)
      const prefix = signed ? balance.prefix : !hdfc && operators.includes(k) ? 2 : 1
      const value = await recognizeDigits(worker, c, prefix)
      if (value === undefined) continue
      if (signed && (/[(]/.test(raw) || !balance.agrees(value))) continue
      out[k] = signed && balance.negative ? -value : value
    } finally {
      free(c)
    }
  }
  return out
}
async function rowCell(
  source: HTMLCanvasElement,
  worker: OCRWorker,
  box: number[],
  coarseText: string,
  check: () => void,
) {
  const c = crop(source, box[0], box[1], box[2], box[3])
  if (!c) return
  try {
    const { green, runs } = ink(c, (r, g, b) => Math.min(r, g, b) < 145 && Math.max(r, g, b) < 248)
    if (!runs.length) return
    // The narrow OCR read keeps signs. The original digit-only crop
    // recovers the magnitude independently and cannot decide direction.
    const legacyPrefix = green ? 2 : 1
    const legacy = await recognizeDigits(worker, c, legacyPrefix, true)
    check()
    const cell = observeOcrAmount((await recognize(c, worker, PSM.SINGLE_LINE)).text)
    check()
    const coarse = observeOcrAmount(coarseText)
    const prefix = numeralsPrefix(cell, coarse)
    const framed =
      prefix === legacyPrefix ? legacy : prefix ? await recognizeDigits(worker, c, prefix, true) : undefined
    return resolveOcrAmount(cell, coarse, green, legacy, framed)
  } finally {
    free(c)
  }
}
function wordWithAmount(amount: OcrRowAmount, x0: number, x1: number, y: number, h: number): Word {
  return { t: typeof amount === 'string' ? '?' : (amount.amount / 100).toFixed(2), ocrAmount: amount, x0, x1, y, h }
}
async function refineScapia(
  source: HTMLCanvasElement,
  p: StatementPage,
  worker: OCRWorker,
  scale: number,
  check: () => void,
) {
  for (const l of pageLines(p)) {
    const date = l.words.find((w) => w.x0 >= p.width * 0.11 && w.x0 < p.width * 0.22 && leadingDate(w.t))
    if (!date) continue
    check()
    if (!l.words.some((w) => w.x0 >= p.width * 0.28 && w.x0 < p.width * 0.6 && /[\p{L}\p{N}]/u.test(w.t))) {
      const words = await region(
        source,
        worker,
        scale,
        [0.28, (date.y - date.h * 1.4) / p.height, 0.6, (date.y + date.h * 0.45) / p.height],
        PSM.SINGLE_LINE,
      )
      const desc = words
        .map((w) => w.t)
        .join(' ')
        .trim()
      if (desc) p.words.push({ t: desc, x0: p.width * 0.3, x1: p.width * 0.59, y: date.y, h: date.h })
    }
    const left = p.width * 0.69,
      right = p.width * 0.82
    const cell = await rowCell(
      source,
      worker,
      [left * scale, (date.y - date.h * 1.25) * scale, right * scale, (date.y + date.h * 0.35) * scale],
      within(l.words, left, right),
      check,
    )
    if (!cell) continue
    p.words = p.words.filter(
      (w) => !(Math.abs(w.y - date.y) <= Math.max(3, date.h * 0.7) && w.x0 >= left && w.x0 < right),
    )
    p.words.push(wordWithAmount(cell, p.width * 0.74, p.width * 0.81, date.y, date.h))
  }
}
async function refineHdfc(
  source: HTMLCanvasElement,
  p: StatementPage,
  worker: OCRWorker,
  scale: number,
  check: () => void,
) {
  const ls = pageLines(p)
  for (const [at, header] of ls.entries()) {
    if (!hdfcHeader.test(header.text)) continue
    const cols = hdfcColumns(p, header)
    if (!cols) continue
    const { xAmount, xPI, xDate, xDesc } = cols
    const ending = ls.findIndex((l, j) => j > at && hdfcTableEnd(l, xDesc))
    for (const l of ls.slice(at + 1, ending < 0 ? undefined : ending)) {
      if (!leadingDate(within(l.words, xDate - p.width * 0.008, xDesc))) continue
      check()
      const left = xAmount - p.width * 0.075,
        right = xPI - p.width * 0.003
      const cell = await rowCell(
        source,
        worker,
        [left * scale, (l.y - l.h * 1.15) * scale, right * scale, (l.y + l.h * 0.3) * scale],
        within(l.words, left, right),
        check,
      )
      if (!cell) continue
      p.words = p.words.filter(
        (w) => !(Math.abs(w.y - l.y) <= Math.max(2, Math.min(l.h, w.h) * 0.45) && w.x0 >= left && w.x0 < right),
      )
      p.words.push(wordWithAmount(cell, xAmount, xPI - 2, l.y, l.h))
    }
  }
}
export async function readImagePage(
  source: HTMLCanvasElement,
  worker: OCRWorker,
  p: StatementPage,
  scale: number,
  first: StatementPage | undefined,
  check: () => void,
) {
  const coarse = await recognize(source, worker, PSM.SPARSE_TEXT, '', true)
  check()
  p.words = wordsFrom(coarse, scale)
  p.method = p.words.length ? 'ocr' : 'unreadable'
  if (!p.words.length) return
  const lines = pageLines(p),
    firstLines = first ? pageLines(first) : lines
  const has = (re: RegExp, ls = lines) => ls.some((l) => re.test(l.text))
  const a4 = Math.abs(p.width / p.height - 595 / 842) < 0.035
  const scapia = a4 && has(/\bscapia\b/i, firstLines) && has(/federal bank|account summary/i, firstLines)
  const hdfc = a4 && has(/hdfc bank|upi rupay credit card statement/i, firstLines)
  if (scapia) {
    if (!first && has(/account summary/i)) {
      p.summary = await summary(source, worker, 'scapia', check)
      // The Scapia panel prints these labels directly above their values.
      // Reading each cell separately avoids a nearby finance figure merging
      // with a date or selecting the statement date as the date due.
      const boxes = [
        ['statementDate', [0.015, 0.207, 0.138, 0.265], /statement\s+date/i],
        ['due', [0.145, 0.207, 0.285, 0.265], /due\s+date/i],
      ] as const
      for (const [field, box, label] of boxes) {
        check()
        const words = await region(source, worker, scale, [...box], PSM.SINGLE_BLOCK)
        const lines = pageLines({ ...p, words })
        if (!lines.some((l) => label.test(l.text))) continue
        const options = new Set(lines.flatMap((l) => leadingDate(l.text)?.day ?? []))
        if (options.size === 1) (p.period ??= {})[field] = [...options][0]
      }
    }
    if (first) {
      check()
      // The body-only transaction refinement below drops the page header.
      // Save independent header readings before it replaces the coarse text.
      const words = await region(source, worker, scale, [...scapiaCyclePanel])
      const cycles = [...scapiaCycleDates(p), ...scapiaCycleDates(p, words)]
      if (cycles.length) (p.periodCandidates ??= {}).cycles = cycles
    }
    if (has(/your (?:emi )?transactions/i)) {
      check()
      const words = await region(source, worker, scale, [0.04, 0.14, 0.96, 0.8])
      if (pageLines({ ...p, words }).some((l) => /your (?:emi )?transactions/i.test(l.text))) {
        p.words = words
        await refineScapia(source, p, worker, scale, check)
      }
    }
  }
  if (hdfc) {
    if (!first) {
      p.summary = await summary(source, worker, 'hdfc', check)
      check()
      const words = await region(source, worker, scale, [...hdfcDuePanel], PSM.SINGLE_BLOCK, true)
      const due = hdfcDueDates(p, words)
      if (due.length) (p.periodCandidates ??= {}).due = due
    }
    await refineHdfc(source, p, worker, scale, check)
  }
}
