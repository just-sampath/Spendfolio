import { getDocument, GlobalWorkerOptions, PasswordResponses, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import rendererWorker from 'pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url'
import { MAX_IMPORT_PAGES } from '../../../domain/statements/statement-import'
import { MAX_PAGE_WORDS, printedCardEnding } from './layout'
import type { StatementPage, Word } from './layout'
import { abort, normalizePdfPages, StatementPdfError } from './protocol'
import type { PdfReadOptions } from './protocol'
import type { Worker as OCRWorker } from 'tesseract.js'

const MAX_PIXELS = 8_000_000
const MAX_EMBEDDED_PIXELS = 28_000_000
const MAX_SPAN_LENGTH = 4000
const MAX_TEXT_BYTES = 96_000
const MAX_RUN_MS = 6 * 60_000
const absolute = (src: string) => {
  const u = new URL(src, location.href)
  if (u.origin !== location.origin) throw new StatementPdfError('engine')
  return u.href
}
const weights = [
  [/[ijl.,:;'|!]/, 0.25],
  [/[ frt()[\]/\\-]/, 0.31],
  [/[mwMW@%]/, 0.86],
  [/[A-Z&]/, 0.69],
] as const
const weightOf = (t: string) => weights.find(([re]) => re.test(t))?.[1] ?? 0.55
function wordsAt(str: string, x: number, y: number, width: number, h: number): Word[] {
  const uniform = /(^|\S)\s{3,}\S/.test(str),
    widths = Array.from(str, (t) => (uniform ? 1 : weightOf(t)))
  // Offsets are JS string indices. Handle surrogate pairs without drifting
  // the geometry of subsequent columns.
  const positions = [0]
  let pen = 0
  for (const [i, t] of Array.from(str).entries())
    for (let k = 0; k < t.length; k++) {
      pen += widths[i] / t.length
      positions.push(pen)
    }
  return [...str.matchAll(/\S+/gu)]
    .map(({ 0: t, index }) => ({
      t,
      x0: x + (width * positions[index]) / pen,
      x1: x + (width * positions[index + t.length]) / pen,
      y,
      h,
    }))
    .filter((w) => w.t.length <= 400)
}
/** Closing comes last. What was read, or the first error, is already decided. */
const ignoreClosing = () => {}

async function textPage(page: PDFPageProxy, v: PageViewport, check: () => void) {
  const vt = v.transform,
    words: Word[] = []
  const reader = page.streamTextContent().getReader()
  let count = 0,
    ended = false
  try {
    for (;;) {
      check()
      const next = await reader.read()
      if (next.done) {
        ended = true
        break
      }
      for (const item of next.value.items) {
        if (!('str' in item) || !item.str.trim()) continue
        count += item.str.length
        if (item.str.length > MAX_SPAN_LENGTH || count > MAX_TEXT_BYTES) throw new StatementPdfError('limit')
        const t = item.transform
        const a = vt[0] * t[0] + vt[2] * t[1],
          b = vt[1] * t[0] + vt[3] * t[1]
        if (a <= 0 || Math.abs(b) > Math.abs(a) * 0.05) continue
        const h = Math.hypot(vt[0] * t[2] + vt[2] * t[3], vt[1] * t[2] + vt[3] * t[3]) || item.height || 8
        const x = vt[0] * t[4] + vt[2] * t[5] + vt[4],
          y = vt[1] * t[4] + vt[3] * t[5] + vt[5]
        if ([x, y, item.width, h].every(Number.isFinite)) words.push(...wordsAt(item.str, x, y, item.width, h))
        if (words.length > MAX_PAGE_WORDS) throw new StatementPdfError('limit')
      }
    }
    return words
  } finally {
    if (!ended) await reader.cancel().catch(ignoreClosing)
    reader.releaseLock()
  }
}
function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => {
      /* The caller is told that reading was cancelled, however this ends. */
    })
    return Promise.reject(abort())
  }
  return new Promise((resolve, reject) => {
    const cancel = () => reject(abort())
    signal.addEventListener('abort', cancel, { once: true })
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

function openPdf(bytes: Uint8Array<ArrayBuffer>, password: string) {
  GlobalWorkerOptions.workerSrc = absolute(pdfWorker)
  GlobalWorkerOptions.rendererSrc = absolute(rendererWorker)
  const assets = absolute('./statement-reader-v1/')
  return getDocument({
    data: bytes,
    password,
    verbosity: VerbosityLevel.ERRORS,
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    stopAtErrors: true,
    maxImageSize: MAX_EMBEDDED_PIXELS,
    canvasMaxAreaInBytes: MAX_PIXELS * 4,
    cMapUrl: assets + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/',
    iccUrl: assets + 'iccs/',
    wasmUrl: assets + 'wasm/',
  })
}
/** Only the masked card number of a text PDF that was read before. A locked or
 * scanned file gives nothing, and the person is told that it was not compared. */
export async function readCardEnding(bytes: Uint8Array<ArrayBuffer>, password: string, outer?: AbortSignal) {
  const ended = new AbortController(),
    { signal } = ended,
    cancel = () => ended.abort(),
    timer = setTimeout(cancel, 15_000),
    loader = openPdf(bytes, password)
  outer?.addEventListener('abort', cancel, { once: true })
  if (outer?.aborted) cancel()
  try {
    const page = await bounded((await bounded(loader.promise, signal)).getPage(1), signal),
      v = page.getViewport({ scale: 1 })
    return printedCardEnding([
      {
        width: v.width,
        height: v.height,
        method: 'text',
        words: await bounded(
          textPage(page, v, () => {}),
          signal,
        ),
      },
    ])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    outer?.removeEventListener('abort', cancel)
    await loader.destroy().catch(ignoreClosing)
  }
}

/** PDF parsing and rendering use PDF.js workers. OCR and the layout pass run
 * in additional dedicated workers. No document URL, scripts, forms, external
 * links, embedded attachments or password leave this page's installed build. */
export async function decodeStatementPdf(
  bytes: Uint8Array<ArrayBuffer>,
  password: string,
  options: PdfReadOptions = {},
) {
  const ended = new AbortController(),
    signal = ended.signal,
    outer = options.signal
  const cancel = () => ended.abort()
  outer?.addEventListener('abort', cancel, { once: true })
  if (outer?.aborted) cancel()
  let timeLimit = false
  const timer = setTimeout(() => {
    timeLimit = true
    cancel()
  }, MAX_RUN_MS)
  const check = () => {
    if (signal.aborted) throw abort()
  }
  let activeRender: RenderTask | undefined, ocr: OCRWorker | undefined
  const report = options.progress ?? (() => {})
  const loader = openPdf(bytes, password)
  let destroying: Promise<void> | undefined
  const free = () => {
    activeRender?.cancel()
    if (ocr) {
      void ocr.terminate().catch(ignoreClosing)
      ocr = undefined
    }
    destroying ??= loader.destroy().catch(ignoreClosing)
  }
  signal.addEventListener('abort', free, { once: true })
  try {
    check()
    report({ phase: 'opening' })
    const doc = await bounded(loader.promise, signal)
    if (doc.numPages < 1 || doc.numPages > MAX_IMPORT_PAGES) throw new StatementPdfError('too-many-pages')
    const pages: StatementPage[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      check()
      report({ phase: 'text', page: n, pages: doc.numPages })
      const page = await bounded(doc.getPage(n), signal)
      try {
        const v = page.getViewport({ scale: 1 })
        if (
          ![v.width, v.height].every((x) => Number.isFinite(x) && x > 0 && x < 12_000) ||
          v.width * v.height > 40_000_000
        )
          throw new StatementPdfError('limit')
        const p: StatementPage = {
          width: v.width,
          height: v.height,
          words: options.forceScan ? [] : await bounded(textPage(page, v, check), signal),
          method: 'text',
        }
        if (!p.words.length) {
          if (!ocr) {
            report({ phase: 'recognizer' })
            const engine = await bounded(import('./ocr'), signal)
            const started = engine.openOCR().then((w) => {
              if (signal.aborted) {
                void w.terminate().catch(ignoreClosing)
                throw abort()
              }
              return w
            })
            ocr = await bounded(started, signal)
          }
          report({ phase: 'scan', page: n, pages: doc.numPages })
          const scale = Math.min(3.5, Math.sqrt(MAX_PIXELS / (v.width * v.height)))
          const scaled = page.getViewport({ scale }),
            canvas = document.createElement('canvas')
          canvas.width = Math.ceil(scaled.width)
          canvas.height = Math.ceil(scaled.height)
          try {
            activeRender = page.render({ canvas, viewport: scaled, background: '#ffffff' })
            await bounded(activeRender.promise, signal)
            activeRender = undefined
            const engine = await import('./ocr')
            check()
            await bounded(engine.readImagePage(canvas, ocr!, p, scale, pages[0], check), signal)
          } finally {
            canvas.width = canvas.height = 0
          }
        }
        pages.push(p)
      } finally {
        page.cleanup()
      }
    }
    check()
    report({ phase: 'checking' })
    return await normalizePdfPages(pages, signal)
  } catch (err) {
    if (signal.aborted) throw new StatementPdfError(timeLimit ? 'limit' : 'cancelled')
    if (err instanceof StatementPdfError) throw err
    if (err && typeof err === 'object' && 'name' in err && err.name === 'PasswordException') {
      throw new StatementPdfError(
        'code' in err && err.code === PasswordResponses.INCORRECT_PASSWORD ? 'wrong-password' : 'password',
      )
    }
    if (
      err &&
      typeof err === 'object' &&
      'name' in err &&
      ['InvalidPDFException', 'FormatError', 'MissingPDFException'].includes(String(err.name))
    )
      throw new StatementPdfError('invalid-file')
    throw new StatementPdfError('engine')
  } finally {
    signal.removeEventListener('abort', free)
    outer?.removeEventListener('abort', cancel)
    clearTimeout(timer)
    free()
    await destroying
  }
}
