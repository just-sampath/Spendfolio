import { MAX_IMPORT_BYTES } from '../../../domain/statements/statement-import'
import { digest } from '../../core/repository'
import type { ParsedStatement } from '../../../domain/statements/statement-import'
import type { StatementPage } from './layout'

export type StatementPdfCode =
  | 'password'
  | 'wrong-password'
  | 'invalid-file'
  | 'too-big'
  | 'too-many-pages'
  | 'limit'
  | 'engine'
  | 'unsupported'
  | 'no-rows'
  | 'too-many-rows'
  | 'cancelled'
export class StatementPdfError extends Error {
  constructor(readonly code: StatementPdfCode) {
    super(code)
    this.name = 'StatementPdfError'
  }
}
export type ReadProgress = {
  phase: 'opening' | 'recognizer' | 'text' | 'scan' | 'checking'
  page?: number
  pages?: number
}
/** The card ending is only compared with the chosen card. It is never saved. */
export interface ReadStatement {
  data: ParsedStatement
  cardEnding?: string
}
export type LayoutMessage = ReadStatement | { error: 'unsupported' | 'no-rows' | 'too-many-rows' | 'engine' }
export type PdfReadOptions = { signal?: AbortSignal; forceScan?: boolean; progress?: (progress: ReadProgress) => void }
export const abort = () => new StatementPdfError('cancelled')
export async function readStatementFile(file: File, signal?: AbortSignal) {
  if (signal?.aborted) throw abort()
  if (file.size > MAX_IMPORT_BYTES) throw new StatementPdfError('too-big')
  if (!file.size) throw new StatementPdfError('invalid-file')
  const prefix = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  if (!/%PDF-\d\.\d/.test(new TextDecoder('iso-8859-1').decode(prefix))) throw new StatementPdfError('invalid-file')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const sourceHash = await digest(bytes)
  if (signal?.aborted) throw abort()
  return { bytes, sourceHash }
}
export function normalizePdfPages(pages: StatementPage[], signal: AbortSignal): Promise<ReadStatement> {
  if (signal.aborted) return Promise.reject(abort())
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./parse.worker.ts', import.meta.url), {
      type: 'module',
      name: 'statement-layout',
    })
    const close = () => {
      signal.removeEventListener('abort', cancel)
      worker.terminate()
    }
    const cancel = () => {
      close()
      reject(abort())
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = (event: MessageEvent<LayoutMessage>) => {
      close()
      if ('data' in event.data) resolve(event.data)
      else reject(new StatementPdfError(event.data.error))
    }
    worker.onerror = worker.onmessageerror = () => {
      close()
      reject(new StatementPdfError('engine'))
    }
    try {
      worker.postMessage(pages)
    } catch {
      close()
      reject(new StatementPdfError('engine'))
    }
  })
}
